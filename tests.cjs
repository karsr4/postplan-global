const assert=require("node:assert/strict");
const P=require("./planner.js");
const cfg=P.settings();
assert(P.validWindows(cfg.work)&&P.validWindows(cfg.rest));
assert.equal(P.dayType("2026-12-16",cfg),"work");
assert.equal(P.dayType("2026-12-20",cfg),"rest");
assert.notDeepEqual(P.windowsFor("2026-12-16",cfg),P.windowsFor("2026-12-20",cfg));
assert.equal(P.dayType("2026-12-18",P.settings({weekend:[5,6]})),"rest");
assert(!P.validWindows(["08:00-08:15",...cfg.work.slice(1)]));
for(const zone of ["Europe/Sofia","Europe/Copenhagen","Europe/London","America/Los_Angeles","Asia/Tokyo","Asia/Kolkata","Pacific/Auckland"]){
  for(const date of ["2026-12-16","2026-12-20","2026-07-19"]){
    for(let run=0;run<3;run++){
      let d=P.createDay(date,zone,cfg);
      for(let p=0;p<4;p++){
        const old=JSON.parse(JSON.stringify(d.times));
        d=P.generateForDay(d,p,10);
        for(const [key,t] of Object.entries(old))assert.deepEqual(d.times[key],t);
        assert.equal(d.times[p].length,10);
        assert(P.validDay(d));
        d.times[p].forEach(ep=>assert.equal(P.at(ep,zone).date,date));
      }
      const all=Object.values(d.times).flat().sort((a,b)=>a-b);
      assert.equal(all.length,40);for(let i=1;i<all.length;i++)assert(all[i]-all[i-1]>=5);
      for(let p=0;p<4;p++){
        const old=JSON.parse(JSON.stringify(d.times)),n=1+Math.floor(Math.random()*10);
        d=P.generateForDay(d,p,n,{regenerate:true});
        assert.equal(d.times[p].length,n);for(const [key,t] of Object.entries(old))if(+key!==p)assert.deepEqual(d.times[key],t);
        assert(P.validDay(d));
      }
    }
  }
}
for(const zone of ["Europe/Sofia","Europe/Copenhagen","Europe/London","America/Los_Angeles","Asia/Tokyo","Asia/Kolkata"]){
  for(const date of ["2026-12-16","2026-12-20"]){
    let d=P.createDay(date,zone,cfg);
    for(let p=0;p<4;p++){
      d=P.generateForDay(d,p,5);
      const times=d.times[p].map(ep=>P.at(ep,zone).time);
      times.forEach((time,j)=>{
        const [a,b]=d.windows[j].split("-").map(P.minute);
        assert(P.minute(time)>=a&&P.minute(time)<=b);
      });
    }
  }
}
const toAM=(date,time,zone)=>P.armenia(P.epochFor(date,time,zone),date);
assert.deepEqual(toAM("2026-12-16","20:00","Europe/Sofia"),{date:"2026-12-16",time:"22:00",dayOffset:0});
assert.equal(toAM("2026-07-16","20:00","Europe/Sofia").time,"21:00");
assert.deepEqual(toAM("2026-12-16","21:00","Europe/London"),{date:"2026-12-17",time:"01:00",dayOffset:1});
assert.deepEqual(toAM("2026-12-16","08:00","Pacific/Auckland"),{date:"2026-12-15",time:"23:00",dayOffset:-1});
assert.equal(toAM("2026-12-16","12:00","Asia/Kolkata").time,"10:30");
assert.equal(P.epochFor("2026-03-29","03:30","Europe/Sofia"),undefined);
const legacy={ "2026-12-15":{mode:4,times:{0:["10:15","12:15","15:15","18:15","21:15"],1:["09:05","12:50","15:50","18:50","21:50"]}},
"2026-12-16":{mode:4,times:{0:["10:25","12:30","15:30","18:30","21:30"]}} };
for(const zone of ["Europe/Sofia","America/Los_Angeles","Pacific/Auckland"]){
  const m=P.migrateDays(legacy,zone,cfg);assert.deepEqual(m.unmigrated,{});
  const expected=Object.entries(legacy).flatMap(([date,d])=>Object.values(d.times).flat().map(t=>Math.round(Date.parse(date+"T"+t+":00+04:00")/60000))).sort((a,b)=>a-b);
  const actual=Object.values(m.days).flatMap(d=>Object.values(d.times).flat()).sort((a,b)=>a-b);
  assert.deepEqual(actual,expected);
  for(const d of Object.values(m.days)){assert(P.validDay(d));const updated=P.generateForDay(d,2,7);assert(P.validDay(updated));assert.deepEqual(updated.times[0],d.times[0]);}
}
console.log("PASS: 63 high-density schedules, weekday/weekend, per-country configuration, old data migration, DST, next/previous-day conversions.");
