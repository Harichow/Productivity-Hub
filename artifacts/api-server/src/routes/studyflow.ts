import { Router, type IRouter, type Request } from "express";
import { getAuth } from "@clerk/express";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { DateTime } from "luxon";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db, users, runs, tasks, events, type ExecutionRecord } from "@workspace/db";
import { CreateRunBody, CreateRunResponse, GetRunParams, ListRunsQueryParams, ListRunsResponse,
  StartRunResponse, ListTasksQueryParams, ListTasksResponse, UpdateTaskBody, UpdateTaskResponse,
  GetSummaryResponse, GetConfigResponse } from "@workspace/api-zod";
import { canonicalDates, detail, history, live, ownedRun, processRun, publicRun } from "../lib/execution";
import { aiAvailable, simulationEnabled } from "../lib/ai-parser";

const router: IRouter = Router();
export const authAvailable = () => !!(process.env.CLERK_SECRET_KEY && process.env.CLERK_PUBLISHABLE_KEY);
const owner = (req: Request) => authAvailable() ? getAuth(req).userId ?? "shared-demo" : "shared-demo";
const idOf = (req: Request) => GetRunParams.parse(req.params).id;
const now = () => new Date().toISOString();

router.get("/config", (req,res) => {
  res.json(GetConfigResponse.parse({simulationEnabled:simulationEnabled(), aiAvailable:aiAvailable(),
    authAvailable:authAvailable(), workspaceMode:owner(req)==="shared-demo" ? "demo":"private"}));
});
router.get("/runs", async (req,res): Promise<void> => {
  const {offset=0} = ListRunsQueryParams.parse(req.query);
  const rows = await db.select().from(runs).where(eq(runs.userId,owner(req))).orderBy(desc(runs.startedAt)).limit(20).offset(offset);
  res.json(ListRunsResponse.parse(rows.map(publicRun)));
});
router.post("/runs", async (req,res): Promise<void> => {
  const receivedAt = now(), receivedPerf = performance.now();
  const parsed = CreateRunBody.safeParse(req.body);
  if (!parsed.success) {res.status(400).json({error:"Please send notes as text (up to 12,000 characters), a valid start time, timezone, and 30–480 daily study minutes. Your editor notes have not been cleared."});return;}
  const data = parsed.data, userId = owner(req);
  if (!DateTime.fromISO(data.planningStart,{setZone:true}).isValid || !DateTime.now().setZone(data.timezone).isValid) {
    res.status(400).json({error:"Choose a valid start date/time and timezone. Your notes are still in the editor."});return;
  }
  if (data.parserMode==="simulate-failure" && !simulationEnabled()) {
    res.status(403).json({error:"Failure simulation is available only in development."});return;
  }
  const run = await db.transaction(async tx => {
    await tx.insert(users).values({id:userId}).onConflictDoNothing();
    if(data.idempotencyKey) {
      const [existing] = await tx.select().from(runs).where(and(eq(runs.userId,userId),eq(runs.idempotencyKey,data.idempotencyKey)));
      if(existing) return existing;
    }
    const [created] = await tx.insert(runs).values({id:randomUUID(),userId,...data,startedAt:receivedAt})
      .onConflictDoNothing().returning();
    if(!created) return (await tx.select().from(runs).where(and(eq(runs.userId,userId),eq(runs.idempotencyKey,data.idempotencyKey!))))[0];
    const end=now();
    const initial: ExecutionRecord[] = [
      {runId:created.id,sequence:1,stepId:1,stepName:"Request received",status:"running",attempt:1,
        timestamp:receivedAt,startedAt:receivedAt,endedAt:null,durationMs:null,
        description:"Receiving notes and preserving the original input",error:null,recoveryAction:null},
      {runId:created.id,sequence:2,stepId:1,stepName:"Request received",status:"success",attempt:1,
        timestamp:end,startedAt:receivedAt,endedAt:end,durationMs:performance.now()-receivedPerf,
        description:`Received ${data.originalInput.length} characters; original notes preserved in the database`,error:null,recoveryAction:null},
    ];
    await tx.insert(events).values(initial.map(payload=>({id:randomUUID(),runId:created.id,sequence:payload.sequence,payload})));
    return created;
  });
  res.status(201).json(CreateRunResponse.parse(publicRun(run)));
});
router.get("/runs/:id/history", async (req,res):Promise<void> => {
  const id=idOf(req);
  if(!await ownedRun(id,owner(req))) {res.status(404).json({error:"Run not found in this workspace."});return;}
  res.json(await history(id));
});
router.get("/runs/:id", async(req,res):Promise<void> => {
  const run = await ownedRun(idOf(req),owner(req));
  if(!run){res.status(404).json({error:"Run not found in this workspace."});return;}
  res.json(await detail(run));
});
router.post("/runs/:id/start", async(req,res):Promise<void> => {
  const run=await ownedRun(idOf(req),owner(req));
  if(!run){res.status(404).json({error:"Run not found in this workspace."});return;}
  const [claimed] = await db.update(runs).set({status:"running"}).where(and(eq(runs.id,run.id),eq(runs.status,"pending"))).returning();
  res.status(202).json(StartRunResponse.parse(publicRun(claimed??run)));
  if(claimed) void processRun(claimed).catch(error=>{
    req.log.error({runId:run.id,errorType:error instanceof Error?error.name:"unknown"},"Could not launch study run");
    live.emit(run.id,"error-info",{error:"Processing could not start. Notes are saved; reload the run and retry.",persisted:false});
    live.emit(run.id,"done",{runId:run.id});
  });
});
router.get("/runs/:id/events", async(req,res):Promise<void> => {
  const id=idOf(req), userId=owner(req);
  const run=await ownedRun(id,userId);
  if(!run){res.status(404).json({error:"Run not found in this workspace."});return;}
  res.setHeader("Content-Type","text/event-stream");
  res.setHeader("Cache-Control","no-cache, no-transform");
  res.setHeader("Connection","keep-alive");
  res.setHeader("X-Accel-Buffering","no");
  res.flushHeaders();
  const rawCursor=Number(req.get("Last-Event-ID")??0);
  let last=Number.isSafeInteger(rawCursor)&&rawCursor>=0?rawCursor:0;
  let catchingUp=true, closed=false;
  const buffer: [string,unknown][]=[];
  const send=(name:string,data:unknown)=>{
    if(closed || res.destroyed) return;
    if(name==="execution") {
      const event=data as ExecutionRecord;
      if(event.sequence<=last) return;
      last=event.sequence;
      res.write(`id: ${last}\nevent: execution\ndata: ${JSON.stringify(event)}\n\n`);
    } else res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const listener=(name:string,data:unknown)=>{
    if(catchingUp) buffer.push([name,data]);
    else {send(name,data);if(name==="done")cleanup();}
  };
  let heartbeat: ReturnType<typeof setInterval>|undefined;
  const cleanup=()=>{
    if(closed)return;
    closed=true;live.off(id,listener);if(heartbeat)clearInterval(heartbeat);res.end();
  };
  live.on(id,listener);
  req.on("close",cleanup);
  try {
    const recorded=await history(id);
    for(const event of recorded)send("execution",event);
    catchingUp=false;
    for(const [name,data] of buffer)send(name,data);
    const current=await ownedRun(id,userId);
    if(current && ["completed","failed","interrupted"].includes(current.status)) {
      // One final catch-up closes the history/query-to-terminal-state race.
      for(const event of await history(id))send("execution",event);
      send("result",await detail(current));send("done",{runId:id});cleanup();return;
    }
    if(buffer.some(([name])=>name==="done")) {cleanup();return;}
    heartbeat=setInterval(()=>{
      // Recheck identity on long connections so a revoked/expired session does
      // not keep receiving private records indefinitely.
      if(authAvailable() && userId!=="shared-demo" && getAuth(req).sessionClaims?.exp &&
        Number(getAuth(req).sessionClaims!.exp)*1000<Date.now()){cleanup();return;}
      if(!res.destroyed)res.write(": keepalive\n\n");
    },15000);
  }catch{
    send("error-info",{error:"Execution history is unavailable. Keep your notes and reconnect.",persisted:false});cleanup();
  }
});
router.get("/tasks", async(req,res):Promise<void> => {
  const filters=ListTasksQueryParams.parse(req.query);
  const conditions=[eq(tasks.userId,owner(req)),isNull(tasks.deletedAt)];
  if(filters.runId)conditions.push(eq(tasks.runId,filters.runId));
  if(filters.priority)conditions.push(eq(tasks.priorityBand,filters.priority));
  if(filters.status==="open")conditions.push(isNull(tasks.completedAt));
  if(filters.status==="completed")conditions.push(sql`${tasks.completedAt} is not null`);
  const rows=await db.select().from(tasks).where(and(...conditions)).orderBy(desc(tasks.priorityScore));
  res.json(ListTasksResponse.parse(rows.map(canonicalDates)));
});
router.patch("/tasks/:id", async(req,res):Promise<void> => {
  const input=UpdateTaskBody.parse(req.body);
  const [updated]=await db.update(tasks).set({completedAt:input.completed?now():null,updatedAt:now()})
    .where(and(eq(tasks.id,idOf(req)),eq(tasks.userId,owner(req)),isNull(tasks.deletedAt))).returning();
  if(!updated){res.status(404).json({error:"Task not found."});return;}
  res.json(UpdateTaskResponse.parse(canonicalDates(updated)));
});
router.delete("/tasks/:id", async(req,res):Promise<void> => {
  const [deleted]=await db.update(tasks).set({deletedAt:now(),updatedAt:now()})
    .where(and(eq(tasks.id,idOf(req)),eq(tasks.userId,owner(req)),isNull(tasks.deletedAt))).returning();
  if(!deleted){res.status(404).json({error:"Task not found."});return;}
  res.json({ok:true});
});
router.get("/summary", async(req,res):Promise<void> => {
  const userId=owner(req);
  const [stats]=await db.select({
    totalTasks:sql<number>`count(*)::int`,
    completedTasks:sql<number>`count(*) filter (where ${tasks.completedAt} is not null)::int`,
    studyMinutes:sql<number>`coalesce(sum(${tasks.estimatedMinutes}) filter (where ${tasks.completedAt} is null),0)::int`,
    urgentTasks:sql<number>`count(*) filter (where ${tasks.priorityBand}='urgent' and ${tasks.completedAt} is null)::int`,
  }).from(tasks).where(and(eq(tasks.userId,userId),isNull(tasks.deletedAt)));
  const [count]=await db.select({totalRuns:sql<number>`count(*)::int`}).from(runs).where(eq(runs.userId,userId));
  res.json(GetSummaryResponse.parse({...stats,...count}));
});
export default router;
