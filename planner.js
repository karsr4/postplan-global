(function(root){
  "use strict";
  const MIN_GAP=5,MIN_POSTS=1,MAX_POSTS=10,MIN_START=6*60,MAX_END=23*60+30;
  // Starting hypotheses using broad industry benchmarks, not country- or page-specific Insights.
  const DEFAULT_WORK=["08:00-09:30","11:45-13:15","14:45-16:00","17:30-19:00","20:00-21:30"];
  const DEFAULT_REST=["09:00-10:30","11:30-13:00","14:30-16:00","17:30-19:00","20:00-21:30"];
  const timePattern=/^([01]\d|2[0-3]):[0-5]\d$/;
  const datePattern=/^\d{4}-\d{2}-\d{2}$/;
  const minute=t=>{const [h,m]=t.split(":").map(Number);return h*60+m;};
  const format=n=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
  const toParts=r=>r.split("-").map(minute);
  const separated=(a,b)=>Math.abs(a-b)>=MIN_GAP;
  const available=(n,blocked)=>blocked.every(m=>separated(n,m));
  const sorted=a=>a.slice().sort((a,b)=>a-b);
  const pick=(a,rng)=>a[Math.min(a.length-1,Math.max(0,Math.floor(rng()*a.length)))];
  const dayIndex=date=>new Date(date+"T12:00:00Z").getUTCDay();
  const dayNumber=date=>Math.round(Date.parse(date)/86400000);
  function validWindows(w){
    if(!Array.isArray(w)||w.length!==5)return false;
    let prev=null;
    for(const r of w){
      if(typeof r!=="string")return false;
      const parts=r.split("-");
      if(parts.length!==2||!parts.every(p=>timePattern.test(p)))return false;
      const [a,b]=parts.map(minute);
      if(a<MIN_START||b>MAX_END||b-a<60||(prev!==null&&a-prev<MIN_GAP))return false;
      prev=b;
    }
    return toParts(w[4])[1]-toParts(w[0])[0]>=8*60;
  }
  function settings(input){
    const work=validWindows(input?.work)?input.work.slice():DEFAULT_WORK.slice();
    const rest=validWindows(input?.rest)?input.rest.slice():DEFAULT_REST.slice();
    const weekend=Array.isArray(input?.weekend)&&input.weekend.every(d=>Number.isInteger(d)&&d>=0&&d<=6)?[...new Set(input.weekend)].sort():[0,6];
    return {work,rest,weekend};
  }
  const dayType=(date,config)=>settings(config).weekend.includes(dayIndex(date))?"rest":"work";
  const windowsFor=(date,config)=>settings(config)[dayType(date,config)];
  const zoneFormats=new Map();
  function getFormatter(zone){
    if(!zoneFormats.has(zone))zoneFormats.set(zone,new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}));
    return zoneFormats.get(zone);
  }
  function at(epoch,zone){
    const parts=Object.fromEntries(getFormatter(zone).formatToParts(new Date(epoch*60000)).map(p=>[p.type,p.value]));
    return {date:parts.year+"-"+parts.month+"-"+parts.day,time:parts.hour+":"+parts.minute};
  }
  function wallNumber(date,time){return Math.round(Date.parse(date+"T"+time+":00Z")/60000);}
  function atWithShift(epoch,zone,referenceDate){
    const p=at(epoch,zone);
    return {...p,dayOffset:dayNumber(p.date)-dayNumber(referenceDate)};
  }
  function armenia(epoch,referenceDate){return atWithShift(epoch,"Asia/Yerevan",referenceDate);}
  const localTime=(date,time,zone)=>atWithShift(Math.round(Date.parse(date+"T"+time+":00+04:00")/60000),zone,date);
  const now=zone=>at(Math.floor(Date.now()/60000),zone||"Asia/Yerevan").date;
  // Find all offset candidates around the chosen local day; handle daylight-saving changes
  // and non-hour offsets, rejecting nonexistent wall times.
  const wallMaps=new Map();
  function wallMap(date,zone){
    const key=date+"|"+zone;
    if(wallMaps.has(key))return wallMaps.get(key);
    const midnight=wallNumber(date,"00:00"),offsets=new Set();
    for(let s=-36*60;s<=48*60;s+=12*60){
      const instant=midnight+s,p=at(instant,zone);
      offsets.add(wallNumber(p.date,p.time)-instant);
    }
    const map=new Map();
    for(let m=0;m<1440;m++){
      const label=format(m);
      const matches=[];
      for(const offset of offsets){
        const instant=midnight+m-offset,p=at(instant,zone);
        if(p.date===date&&p.time===label)matches.push(instant);
      }
      if(matches.length)map.set(m,Math.min(...matches));
    }
    if(wallMaps.size>=36)wallMaps.delete(wallMaps.keys().next().value);
    wallMaps.set(key,map);return map;
  }
  function epochFor(date,wall,zone){return wallMap(date,zone).get(typeof wall==="string"?minute(wall):wall);}
  function pool(date,zone,start,end){
    const map=wallMap(date,zone),out=[];
    for(let m=start;m<=end;m++)if(map.has(m))out.push({wall:m,epoch:map.get(m)});
    return out;
  }
  function reservationRange(range,page,date,zone){
    const [a,b]=toParts(range);
    let hash=0;for(const c of zone)hash=(hash+c.charCodeAt(0))%4;
    const index=((page+dayNumber(date)+hash)%4+4)%4;
    const free=b-a-3*MIN_GAP;
    return [a+index*MIN_GAP+Math.floor(free*index/4),a+index*MIN_GAP+Math.floor(free*(index+1)/4)];
  }
  function validDay(d){
    if(!d||d.v!==2||!datePattern.test(d.date)||typeof d.zone!=="string"||!validWindows(d.windows)||!Array.isArray(d.base)||d.base.length!==4||
      !d.base.every(row=>Array.isArray(row)&&row.length===5&&row.every(Number.isSafeInteger))||!d.times||typeof d.times!=="object"||Array.isArray(d.times))return false;
    const entries=Object.entries(d.times);
    if(!entries.every(([key,t])=>/^[0-3]$/.test(key)&&Array.isArray(t)&&t.length>=1&&t.length<=20&&t.every(Number.isSafeInteger)))return false;
    const reservations=sorted(d.base.flat()),actual=sorted(entries.flatMap(([,t])=>t));
    if(!reservations.every((v,i)=>i===0||v-reservations[i-1]>=MIN_GAP)||!actual.every((v,i)=>i===0||v-actual[i-1]>=MIN_GAP))return false;
    try{
      if(![...reservations,...actual].every(v=>at(v,d.zone).date===d.date))return false;
    }catch{return false;}
    for(const [key,t] of entries){
      const other=d.base.flatMap((row,i)=>i===Number(key)?[]:row);
      if(!t.every(v=>available(v,other)))return false;
    }
    return true;
  }
  // Reserve five per-page anchors even if only one or two pages are active today.
  // Legacy saved instants are immutable blockers when assigning new anchors.
  function createDay(date,zone,config,legacyTimes={},rng=Math.random){
    const windows=windowsFor(date,config),allLegacy=Object.values(legacyTimes).flat(),blocked=allLegacy.slice();
    const base=Array.from({length:4},()=>[]);
    const preferred=pool(date,zone,MIN_START,MAX_END);
    for(let w=0;w<5;w++)for(let page=0;page<4;page++){
      const [a,b]=reservationRange(windows[w],page,date,zone);
      let candidates=pool(date,zone,a,b).filter(t=>available(t.epoch,blocked));
      if(!candidates.length){
        const [wa,wb]=toParts(windows[w]);candidates=pool(date,zone,wa,wb).filter(t=>available(t.epoch,blocked));
      }
      if(!candidates.length){
        const center=(a+b)/2;
        const sortedCandidates=preferred.filter(t=>available(t.epoch,blocked)).sort((x,y)=>Math.abs(x.wall-center)-Math.abs(y.wall-center));
        candidates=sortedCandidates.slice(0,10);
      }
      if(!candidates.length)throw new Error("No available reservation");
      const chosen=pick(candidates,rng).epoch;base[page].push(chosen);blocked.push(chosen);
    }
    const day={v:2,date,zone,windows:windows.slice(),kind:dayType(date,config),base:base.map(sorted),times:Object.fromEntries(Object.entries(legacyTimes).map(([k,t])=>[k,sorted(t)])),legacyPages:Object.keys(legacyTimes)};
    if(!validDay(day))throw new Error("Invalid local-day reservation");return day;
  }
  function generateForDay(day,page,count,{regenerate=false,rng=Math.random}={}){
    if(!validDay(day)||!Number.isInteger(page)||page<0||page>=4||!Number.isInteger(count)||count<MIN_POSTS||count>MAX_POSTS)throw new Error("Invalid daily plan");
    const blocked=day.base.flatMap((row,i)=>i===page?[]:row).concat(Object.entries(day.times).flatMap(([i,row])=>Number(i)===page?[]:row));
    let base=day.base[page].slice();
    if(regenerate){
      const next=[];
      day.windows.forEach((range,i)=>{
        const [a,b]=reservationRange(range,page,day.date,day.zone);
        const candidates=pool(day.date,day.zone,a,b).filter(t=>available(t.epoch,blocked)&&available(t.epoch,next));
        if(candidates.length)next.push(pick(candidates,rng).epoch);
        else {
          const fallback=base.find(t=>available(t,blocked)&&available(t,next));
          if(fallback!==undefined)next.push(fallback);
        }
      });
      if(next.length===5)base=sorted(next);
    }
    const subsets={1:[3],2:[1,4],3:[0,2,4],4:[0,1,3,4]};
    let chosen=count<5?subsets[count].map(i=>base[i]):base.slice();
    const start=toParts(day.windows[0])[0],end=toParts(day.windows[4])[1];
    const candidates=pool(day.date,day.zone,start,end);
    while(chosen.length<count){
      let best=-1,options=[];
      for(const t of candidates){
        if(!available(t.epoch,blocked)||!available(t.epoch,chosen))continue;
        const distance=Math.min(...chosen.map(v=>Math.abs(t.epoch-v)));
        if(distance>best){best=distance;options=options.filter(o=>o.distance>=best-5);}
        if(distance>=best-5)options.push({epoch:t.epoch,distance});
      }
      if(!options.length)throw new Error("No available time");
      chosen.push(pick(options,rng).epoch);
    }
    const result={...day,base:day.base.map((r,i)=>i===page?base:r.slice()),times:{...day.times,[page]:sorted(chosen)},legacyPages:(day.legacyPages||[]).filter(k=>Number(k)!==page)};
    if(!validDay(result))throw new Error("Schedule collision");return result;
  }
  // The old version used Armenian calendar dates and Armenian wall times. Convert
  // each previously saved instant into the correct local calendar day, without moving it.
  function migrateDays(oldDays,zone,config){
    const days={},legacy={},unmigrated={};
    if(!oldDays||typeof oldDays!=="object"||Array.isArray(oldDays))return {days,unmigrated};
    for(const [date,d] of Object.entries(oldDays)){
      if(!datePattern.test(date)||!d||typeof d!=="object")continue;
      if(d.v===2){if(validDay(d)&&d.zone===zone&&d.date===date)days[date]=d;else unmigrated[date]=d;continue;}
      if(!d.times||typeof d.times!=="object")continue;
      for(const [key,arr] of Object.entries(d.times)){
        if(!/^[0-3]$/.test(key)||!Array.isArray(arr))continue;
        for(const time of arr){
          if(typeof time!=="string"||!timePattern.test(time))continue;
          const ep=Math.round(Date.parse(date+"T"+time+":00+04:00")/60000);
          if(!Number.isSafeInteger(ep))continue;
          const local=at(ep,zone);
          (legacy[local.date]??={});(legacy[local.date][key]??=[]).push(ep);
        }
      }
    }
    for(const [date,times] of Object.entries(legacy)){
      const merged={...times};
      if(days[date])for(const [key,t] of Object.entries(days[date].times))merged[key]=[...new Set([...(merged[key]||[]),...t])];
      else Object.keys(merged).forEach(k=>merged[k]=[...new Set(merged[k])]);
      try{days[date]=createDay(date,zone,config,merged);}catch{unmigrated[date]=merged;}
    }
    return {days,unmigrated};
  }
  function csvRow(values){return values.map(v=>{let s=String(v);if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}).join(",");}
  const api={MIN_GAP,MIN_POSTS,MAX_POSTS,MIN_START,MAX_END,minute,format,settings,validWindows,dayType,windowsFor,dayIndex,at,armenia,localTime,epochFor,now,today:now,createDay,generateForDay,validDay,migrateDays,csvRow,reservationRange};
  if(typeof module==="object"&&module.exports)module.exports=api;else root.PostPlanner=api;
})(typeof globalThis!=="undefined"?globalThis:this);
