import { test } from "node:test";
import assert from "node:assert/strict";
import { DateTime } from "luxon";
import { deadline, parseLocal, prioritize, scheduleTasks, validateNotes } from "../src/lib/planner";
import { extractTasks } from "../src/lib/ai-parser";

const original = "I have an ML exam Monday. I need to revise CNNs and regression, finish my Azure assignment, practice Python, and prepare for an interview.";

test("different notes produce different concrete tasks", () => {
  const first = parseLocal(original, "Asia/Kolkata");
  const second = parseLocal("Read biology tomorrow; finish chemistry assignment Friday", "Asia/Kolkata");
  assert.equal(first.length, 6);
  assert.equal(second.length, 2);
  assert(first.some(t => /regression/i.test(t.title)));
  assert(first.some(t => /azure/i.test(t.title)));
  assert(first.every(t => t.estimatedMinutes >= 15));
  assert.notDeepEqual(first.map(t => t.title), second.map(t => t.title));
});
test("empty and unusable input fail with actionable messages", () => {
  assert.throws(() => validateNotes(""), /empty/);
  assert.throws(() => validateNotes("asdf qwerty zxcvb"), /action and topic/);
  assert.throws(() => validateNotes("1234 !@#$"), /action and topic/);
});
test("relative deadlines respect the user's local day", () => {
  const local = DateTime.fromISO("2026-11-28T22:00:00", {zone:"Asia/Kolkata"});
  assert.equal(deadline("exam Monday", local), "2026-11-30T18:29:59.999Z");
  assert.equal(deadline("tomorrow", local), "2026-11-29T18:29:59.999Z");
});
test("priority is deterministic and recognizes urgency", () => {
  const now = Date.now();
  const base = {title:"Read chapter",sourceExcerpt:"Read chapter",subject:"Study",importance:2,estimatedMinutes:30};
  const ranked = prioritize([{...base,dueAt:new Date(now+3600000).toISOString()},
    {...base,title:"Read optional chapter",dueAt:null,importance:1}],now);
  assert.equal(ranked[0].priorityBand,"urgent");
  assert.equal(ranked[1].priorityBand,"low");
  assert.deepEqual(ranked.map(t=>t.priorityScore),prioritize(ranked,now).map(t=>t.priorityScore));
});
test("schedule allocates every focus minute without overlaps and respects budget", () => {
  const ranked = prioritize(parseLocal(original,"UTC"));
  const start = DateTime.now().plus({days:1}).startOf("day").set({hour:9}).toISO()!;
  const result = scheduleTasks(ranked,start,"UTC",90);
  assert.equal(result.sessions.reduce((n,s)=>n+s.durationMinutes,0),ranked.reduce((n,t)=>n+t.estimatedMinutes,0));
  const days = new Map<string,number>();
  result.sessions.forEach((s,i)=>{
    const day=s.scheduledStart.slice(0,10); days.set(day,(days.get(day)??0)+s.durationMinutes);
    if(i)assert(Date.parse(result.sessions[i-1].scheduledEnd)<=Date.parse(s.scheduledStart));
  });
  assert([...days.values()].every(minutes=>minutes<=90));
});
test("schedule skips existing occupied time",()=>{
  const start=DateTime.now().plus({days:1}).startOf("day").set({hour:9}).toISO()!;
  const busyEnd=DateTime.fromISO(start).plus({minutes:30}).toISO()!;
  const ranked=prioritize(parseLocal("Practice Python tomorrow","UTC"));
  const {sessions}=scheduleTasks(ranked,start,"UTC",120,[{scheduledStart:start,scheduledEnd:busyEnd,durationMinutes:30}]);
  assert(Date.parse(sessions[0].scheduledStart)>=Date.parse(busyEnd));
});
test("two actual adapter errors retry then recover with deterministic tasks",async()=>{
  let calls=0;
  const recorded:{status:string;attempt:number;description:string}[]=[];
  const result=await extractTasks(original,"UTC","simulate-failure",async(status,attempt,description)=>{
    recorded.push({status,attempt,description});
  },async()=>{calls++;throw new Error("test service timeout");});
  assert.equal(calls,2);
  assert.equal(recorded.filter(e=>e.status==="failed").length,2);
  assert(recorded.some(e=>e.status==="retrying"));
  assert.equal(result.source,"local");
  assert.equal(result.recovery,true);
  assert.equal(result.tasks.length,parseLocal(original,"UTC").length);
});
