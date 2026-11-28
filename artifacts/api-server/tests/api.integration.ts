import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool, runs, tasks, sessions, events, users } from "@workspace/db";
import { processRun } from "../src/lib/execution";

const base = "http://localhost:80/api";
const created:string[]=[];
const now=()=>new Date().toISOString();
const original="I have an ML exam Monday. I need to revise CNNs and regression, finish my Azure assignment, practice Python, and prepare for an interview.";
async function request(path:string,method="GET",body?:unknown){
  const res=await fetch(base+path,{method,headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined});
  const data=await res.json();
  assert(res.ok,`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
}
async function execute(input:string,mode="local"){
  const key=randomUUID();
  const payload={originalInput:input,timezone:"Asia/Kolkata",planningStart:now(),dailyStudyMinutes:120,idempotencyKey:key,parserMode:mode};
  const run=await request("/runs","POST",payload);created.push(run.id);
  const same=await request("/runs","POST",payload);assert.equal(same.id,run.id);
  const stream=await fetch(`${base}/runs/${run.id}/events`,{signal:AbortSignal.timeout(45000)});
  assert(stream.ok);
  const reading=stream.text();
  await Promise.all([request(`/runs/${run.id}/start`,"POST"),request(`/runs/${run.id}/start`,"POST")]);
  const text=await reading;
  assert(text.includes("event: done"));
  const detail=await request(`/runs/${run.id}`);
  const history=await request(`/runs/${run.id}/history`);
  assert.deepEqual(history,detail.events);
  assert.equal(new Set(history.map((e:any)=>e.sequence)).size,history.length);
  for(const [index,event]of history.entries()){
    assert.equal(event.sequence,index+1);
    assert.equal(event.runId,run.id);
    assert(Number.isFinite(Date.parse(event.timestamp)));
    if(["success","failed","recovered"].includes(event.status)){
      assert(event.durationMs>=0);assert(event.endedAt);
    }
  }
  const streamed=text.split("\n\n").filter(s=>s.includes("event: execution")).map(s=>JSON.parse(s.split("data: ")[1]));
  assert.deepEqual(streamed,history,"SSE events must exactly match stored events");
  const reconnect=await fetch(`${base}/runs/${run.id}/events`,{headers:{"Last-Event-ID":"4"},signal:AbortSignal.timeout(5000)});
  const reconnectText=await reconnect.text();
  const later=reconnectText.split("\n\n").filter(s=>s.includes("event: execution")).map(s=>JSON.parse(s.split("data: ")[1]));
  assert(later.every((e:any)=>e.sequence>4));
  assert.equal(later.length,history.filter((e:any)=>e.sequence>4).length);
  return detail;
}
const testOwner=`test-${randomUUID()}`;
try{
  const first=await execute(original);
  assert.equal(first.run.status,"completed");assert.equal(first.tasks.length,6);
  assert.equal(first.run.taskCount,6);
  assert.equal(first.events.filter((e:any)=>e.status==="success").length,8);
  const second=await execute("Read biology tomorrow; finish chemistry assignment Friday");
  assert.equal(second.tasks.length,2);assert.notEqual(first.run.durationMs,second.run.durationMs);
  assert.equal((await execute("")).run.status,"failed");
  assert.equal((await execute("asdf qwer zxcvb")).run.status,"failed");
  const fallback=await execute(original,"simulate-failure");
  assert.equal(fallback.run.status,"completed");
  assert.equal(fallback.run.recoveryNeeded,true);
  assert.equal(fallback.run.parserSource,"local");
  assert.equal(fallback.events.filter((e:any)=>e.status==="failed").length,2);
  assert(fallback.events.some((e:any)=>e.status==="retrying"));
  assert(fallback.events.some((e:any)=>e.status==="recovered"));
  const task=first.tasks[0];
  await request(`/tasks/${task.id}`,"PATCH",{completed:true});
  assert((await request(`/runs/${first.run.id}`)).tasks.find((t:any)=>t.id===task.id).completedAt);
  await request(`/tasks/${task.id}`,"PATCH",{completed:false});
  assert.equal((await request(`/runs/${first.run.id}`)).tasks.find((t:any)=>t.id===task.id).completedAt,null);
  await request(`/tasks/${task.id}`,"DELETE");
  const afterDelete=await request(`/runs/${first.run.id}`);
  assert.equal(afterDelete.tasks.length,5);
  assert(afterDelete.sessions.every((s:any)=>s.taskId!==task.id));
  assert.equal(afterDelete.run.taskCount,6,"Historical count must not change after deletion");
  const beforeReplay=await request("/summary");
  for(let i=0;i<3;i++)assert.deepEqual(await request(`/runs/${fallback.run.id}/history`),fallback.events);
  assert.deepEqual(await request("/summary"),beforeReplay,"Reading replay must not run planning");
  const repeat=await request(`/runs/${fallback.run.id}/start`,"POST");
  assert.equal(repeat.status,"completed");
  assert.equal((await request(`/runs/${fallback.run.id}`)).tasks.length,6);
  // Use test-only direct pipeline injection to force a transaction failure after
  // task/session writes. This path is not exposed by any HTTP endpoint.
  await db.insert(users).values({id:testOwner});
  const id=randomUUID();
  const [rollback]=await db.insert(runs).values({id,userId:testOwner,originalInput:"Review algebra tomorrow",
    timezone:"UTC",planningStart:now(),dailyStudyMinutes:90,status:"running"}).returning();
  created.push(id);
  await processRun(rollback,{beforeCommit:()=>{throw new Error("Injected transaction failure");}});
  const [failed]=await db.select().from(runs).where(eq(runs.id,id));
  assert.equal(failed.status,"failed");assert.equal(failed.originalInput,"Review algebra tomorrow");
  assert.equal((await db.select().from(tasks).where(eq(tasks.runId,id))).length,0);
  assert.equal((await db.select().from(sessions).where(eq(sessions.runId,id))).length,0);
  const other=await fetch(`${base}/runs/${id}`);
  assert.equal(other.status,404,"Demo workspace cannot read another owner's run");
  const ai=await execute("Review linear regression tomorrow and practice Python","ai");
  assert.equal(ai.run.status,"completed");
  assert(ai.tasks.length>0);
  process.stdout.write(JSON.stringify({passed:true,normalTaskCount:first.run.taskCount,differentTaskCount:second.run.taskCount,
    normalDurationMs:first.run.durationMs,differentDurationMs:second.run.durationMs,
    simulatedFailures:2,fallbackTaskCount:fallback.tasks.length,aiParserSource:ai.run.parserSource,
    checks:["SSE matches database","reconnect catch-up","idempotent creation/start","empty/unusable validation","completion/reopen/delete persistence",
      "history immutable","replay reads do not mutate","transaction rollback","original notes preserved","owner isolation"]},null,2)+"\n");
}finally{
  // Remove only this test's explicit run IDs, never existing user/demo records.
  if(created.length)await db.transaction(async tx=>{
    await tx.delete(events).where(inArray(events.runId,created));
    await tx.delete(sessions).where(inArray(sessions.runId,created));
    await tx.delete(tasks).where(inArray(tasks.runId,created));
    await tx.delete(runs).where(inArray(runs.id,created));
  });
  await db.delete(users).where(eq(users.id,testOwner));
  await pool.end();
}
