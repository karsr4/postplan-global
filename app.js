"use strict";
const P=window.PostPlanner, Cloud=window.PostPlanCloud, KEY="postplan.global.v1";
const cloudToken=Cloud.tokenFromHash(location.hash);
const cloudMode=cloudToken!==null;
const config=window.POSTPLAN_CLOUD_CONFIG||{};
let cloudClient=null,cloudRevision=null,pendingState=null,syncBusy=false,lastSyncError=null;
let localStateFound=false;
const $=id=>document.getElementById(id);
let displayNames;
try{displayNames=new Intl.DisplayNames(["hy","en"],{type:"region"});}catch{}
const armenianNames={
  AM:"Հայաստան",BG:"Բուլղարիա",HR:"Խորվաթիա",CZ:"Չեխիա",SK:"Սլովակիա",PL:"Լեհաստան",DK:"Դանիա",SE:"Շվեդիա",HU:"Հունգարիա",LV:"Լատվիա",LT:"Լիտվա",EE:"Էստոնիա",RO:"Ռումինիա",RS:"Սերբիա",SI:"Սլովենիա",FI:"Ֆինլանդիա",NO:"Նորվեգիա",IS:"Իսլանդիա",DE:"Գերմանիա",FR:"Ֆրանսիա",GB:"Միացյալ Թագավորություն",US:"ԱՄՆ",ES:"Իսպանիա",IT:"Իտալիա",PT:"Պորտուգալիա",GR:"Հունաստան",CY:"Կիպրոս",TR:"Թուրքիա",UA:"Ուկրաինա",RU:"Ռուսաստան",GE:"Վրաստան",BY:"Բելառուս",CH:"Շվեյցարիա",AT:"Ավստրիա",BE:"Բելգիա",NL:"Նիդեռլանդներ",CA:"Կանադա",AU:"Ավստրալիա",JP:"Ճապոնիա",CN:"Չինաստան",IN:"Հնդկաստան",KR:"Հարավային Կորեա",IL:"Իսրայել",BA:"Բոսնիա և Հերցեգովինա",ME:"Չեռնոգորիա",MK:"Հյուսիսային Մակեդոնիա",MD:"Մոլդովա",IE:"Իռլանդիա"
};
const directory=window.PostPlanCountries.map(record=>({
  ...record,name:armenianNames[record.code]||displayNames?.of(record.code)||record.english,
  zones:record.zones.filter(zone=>{try{new Intl.DateTimeFormat("en",{timeZone:zone});return true;}catch{return false;}})
})).filter(record=>record.zones.length).sort((a,b)=>a.name.localeCompare(b.name,"hy"));
const withCode=code=>directory.find(c=>c.code===code);
const countryId=(code,zone)=>code+"|"+zone;
function newCountry(code,zone){
  const country=withCode(code);
  if(!country||!country.zones.includes(zone))throw new Error("Invalid country/timezone");
  return {id:countryId(code,zone),code,zone,pageCount:2,counts:[5,5,5,5],profile:P.settings(),days:{},migrationArchive:{}};
}
const defaultCountry=()=>newCountry("BG","Europe/Sofia");
const isCount=n=>Number.isInteger(n)&&n>=P.MIN_POSTS&&n<=P.MAX_POSTS;
let storageOK=true;
function normalizeState(old){
  try{
    if(old&&Array.isArray(old.countries)){
      const countries=[];
      for(const item of old.countries){
        if(!item||!withCode(item.code)?.zones.includes(item.zone)||countries.some(c=>c.id===countryId(item.code,item.zone)))continue;
        const c=newCountry(item.code,item.zone);
        c.pageCount=[1,2,3,4].includes(item.pageCount)?item.pageCount:2;
        c.counts=c.counts.map((n,i)=>isCount(item.counts?.[i])?item.counts[i]:n);
        c.profile=P.settings(item.profile);
        const migrated=P.migrateDays(item.days,c.zone,c.profile);
        c.days=migrated.days;
        c.migrationArchive={...(item.migrationArchive||{}),...migrated.unmigrated};
        countries.push(c);
      }
      if(countries.length)return {countries,selected:countries.some(c=>c.id===old.selected)?old.selected:countries[0].id};
    }
  }catch(e){console.error("Invalid saved PostPlan data");}
  return null;
}
function loadLocal(){
  try{
    const restored=normalizeState(JSON.parse(localStorage.getItem(KEY)||"null"));
    if(restored){localStateFound=true;return restored;}
  }catch(e){storageOK=false;}
  const c=defaultCountry();return {countries:[c],selected:c.id};
}
let state=loadLocal(),selectedPage=0,toastTimer;
const country=()=>state.countries.find(c=>c.id===state.selected)||state.countries[0];
let date=P.today(country().zone);
const countryName=c=>withCode(c.code)?.name||c.code;
const data=()=>country().days[date]||null;
const timesFor=page=>data()?.times[page]||null;
const dayPlan=()=>data()||P.createDay(date,country().zone,country().profile);
const weekNames=["Կիրակի","Երկուշաբթի","Երեքշաբթի","Չորեքշաբթի","Հինգշաբթի","Ուրբաթ","Շաբաթ"];
const slotNames=["Առավոտ","Կեսօր","Ցերեկ","Երեկո","Ուշ երեկո"];
const shifts=converted=>converted.dayOffset<0?"Նախորդ օրը՝ ":converted.dayOffset>0?"Հաջորդ օրը՝ ":"";
function setSync(title,message,kind=""){
  $("sync-title").textContent=title;
  const status=$("sync-status");status.textContent=message;
  status.className="meta"+(kind?" sync-"+kind:"");
  // Normal cloud synchronization stays invisible; errors remain actionable.
  $("sync-shell").hidden=cloudMode&&kind!=="error"&&!$("workspace").hidden;
}
function localStatus(){
  setSync("Տեղական ռեժիմ",storageOK
    ?(Cloud.configured(config)?"Տվյալները պահպանվում են այս դիտարկիչում։ Բոլոր սարքերից օգտագործելու համար բացիր քո անձնական հղումը։":"Տվյալները պահպանվում են այստեղ։ Ամպային պահպանումն աշխատելու համար անհրաժեշտ է միացնել Supabase-ը։")
    :"Դիտարկիչը չի թույլատրում տվյալների պահպանումը։",""+(storageOK?"":"error"));
}
function setCloudBusy(busy){
  syncBusy=busy;
  $("workspace").inert=busy||!!pendingState;
  $("sync-retry").hidden=!(pendingState&&!busy&&lastSyncError!=="conflict");
  $("sync-refresh").hidden=!!busy||!cloudClient;
}
function validateRemote(response){
  if(response.status!=="ok"||!Number.isSafeInteger(response.revision)||response.revision<0)throw new Error("invalid workspace");
}
async function writeCloud(){
  if(!pendingState||syncBusy)return;
  lastSyncError=null;setCloudBusy(true);
  setSync("Ամպային պահպանում","Պահպանվում է…");
  try{
    let response=await cloudClient.save(cloudRevision,pendingState);
    // A response may have been lost after committing. Do not write a stale
    // revision; accept it only if the saved state exactly matches our draft.
    if(response.status==="conflict"){
      const remote=await cloudClient.load();
      validateRemote(remote);
      if(Cloud.canonical(remote.state)===Cloud.canonical(pendingState))
        response={status:"ok",revision:remote.revision};
      else{lastSyncError="conflict";throw new Error("revision conflict");}
    }
    if(response.status!=="ok"||!Number.isSafeInteger(response.revision)||response.revision<0)throw new Error("cloud write not accepted");
    cloudRevision=response.revision;pendingState=null;storageOK=true;
    setSync("Ամպային պահպանում","✓ Պահպանված է։ Կարող ես նույն անձնական հղումը բացել ցանկացած սարքից։","good");
  }catch(error){
    storageOK=false;
    setSync("Չպահպանված փոփոխություն",lastSyncError==="conflict"
      ?"Մյուս սարքում տվյալները փոխվել են։ Թարմացրու ամպից՝ այնտեղի տվյալները չվերագրելու համար։"
      :"Ամպային պահպանումը չհաստատվեց։ Կրկնիր պահպանումը կամ թարմացրու ամպից։ Մի՛ փակիր էջը, քանի դեռ փոփոխությունը չի պահպանվել։","error");
  }finally{setCloudBusy(false);render();}
}
function save(){
  if(cloudMode){
    if(!cloudClient||cloudRevision===null||syncBusy||pendingState)return;
    pendingState=JSON.parse(JSON.stringify(state));storageOK=false;
    void writeCloud();
  }else{
    try{localStorage.setItem(KEY,JSON.stringify(state));storageOK=true;}
    catch{storageOK=false;}
    localStatus();
  }
}
async function readCloud(){
  if(syncBusy||!cloudClient)return;
  if(pendingState&&!confirm("Ամպից թարմացնելիս չպահպանված փոփոխությունները կկորչեն։ Շարունակե՞լ։"))return;
  lastSyncError=null;setCloudBusy(true);
  setSync("Ամպային պահպանում","Բեռնում է…");
  try{
    const remote=await cloudClient.load();validateRemote(remote);
    const restored=remote.state===null?null:normalizeState(remote.state);
    if(remote.state!==null&&(!restored||restored.countries.length!==remote.state.countries.length)){
      throw new Error("invalid workspace content");
    }
    cloudRevision=remote.revision;pendingState=null;
    if(restored){state=restored;selectedPage=0;}
    else{
      // The first successful opening imports any existing data from this
      // browser. Later openings always take the authoritative cloud snapshot.
      state=loadLocal();selectedPage=0;
    }
    date=P.today(country().zone);storageOK=true;
    $("workspace").hidden=false;$("copy-link").hidden=false;
    $("data-footer").textContent="Տվյալները պահպանվում են ամպում՝ ըստ ամսաթվի։ Ծրագիրն ինքնուրույն չի հրապարակում Facebook-ում։";
    setSync("Ամպային պահպանում","✓ Տվյալները բեռնված են։ Բացիր այս անձնական հղումը մյուս սարքերում։","good");
    setCloudBusy(false);render();
    if(remote.state===null){save();}
  }catch(error){
    setSync("Ամպային կապի խնդիր","Չհաջողվեց բեռնել ամպային տվյալները։ Ստուգիր կապը, Supabase-ի կարգավորումը և անձնական հղումը, ապա նորից փորձիր։","error");
    storageOK=false;
    setCloudBusy(false);
    // If an initial read failed, no workspace is shown; if a refresh failed,
    // lock existing controls so stale data cannot be written.
    $("workspace").inert=true;
  }
}
window.addEventListener("beforeunload",e=>{if(pendingState){e.preventDefault();e.returnValue="";}});
$("sync-retry").addEventListener("click",()=>void writeCloud());
$("sync-refresh").addEventListener("click",()=>void readCloud());
$("copy-link").addEventListener("click",()=>copyText(location.href,"Անձնական հղումը պատճենված է։ Պահիր այն գաղտնի։","Պատճենիր անձնական հղումը՝ Ctrl+C"));
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function option(value,text){const o=el("option","",text);o.value=value;return o;}
function notify(message){const toast=$("toast");toast.textContent=message;toast.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.hidden=true,3600);}
function dateLabel(d){const [year,month,day]=d.split("-");return day+"."+month+"."+year;}
for(let i=P.MIN_POSTS;i<=P.MAX_POSTS;i++)$("post-count").append(option(String(i),String(i)));
function render(){
  const c=country(),name=countryName(c);
  if(selectedPage>=c.pageCount)selectedPage=0;
  const selector=$("country");selector.replaceChildren();
  state.countries.forEach(item=>{
    const label=countryName(item)+(state.countries.filter(x=>x.code===item.code).length>1?" · "+item.zone:"");
    selector.append(option(item.id,label));
  });
  selector.value=c.id;
  $("zone-note").textContent="Ժամային գոտի՝ "+c.zone.replaceAll("_"," ");
  $("date").value=date;$("page-count").value=String(c.pageCount);$("page-total").textContent=String(c.pageCount);
  $("selected-country").textContent=name;
  $("selected-page").textContent="Էջ "+(selectedPage+1);
  $("selected-date").textContent=dateLabel(date);
  $("local-header").textContent=name+" • տեղական ժամ";
  const config=c.profile,stored=data(),kind=stored?.kind||P.dayType(date,config);
  $("profile-kind").textContent=weekNames[P.dayIndex(date)]+" • "+(kind==="rest"?"Հանգստյան օր":"Աշխատանքային օր");
  const windows=stored?.windows||P.windowsFor(date,config);
  const differs=stored&&JSON.stringify(windows)!==JSON.stringify(P.windowsFor(date,config));
  $("profile-note").textContent=differs?"Այս օրվա պահպանված միջակայքերը չեն փոխվել։ Նոր կարգավորումը գործում է չպլանավորված օրերի համար։":"Ընտրված երկրի տեղական ժամերով • սկզբնական փորձարկման միջակայքեր։";
  const chips=$("window-chips");chips.replaceChildren();
  windows.forEach((range,i)=>{const chip=el("span","window-chip",range.replace("-","–"));chips.append(chip);});
  $("post-count").value=String(c.counts[selectedPage]);
  const list=$("pages");list.replaceChildren();
  for(let i=0;i<c.pageCount;i++){
    const b=el("button","page-button"+(i===selectedPage?" active":""));
    b.type="button";b.setAttribute("aria-pressed",String(i===selectedPage));
    const details=el("span","page-copy");
    details.append(el("span","page-name","Էջ "+(i+1)),el("span","page-meta",c.counts[i]+" փոստ / օր"));
    b.append(el("span","page-avatar",String(i+1)),details);
    if(timesFor(i))b.append(el("span","ready","✓"));
    b.addEventListener("click",()=>{selectedPage=i;render();});list.append(b);
  }
  const times=timesFor(selectedPage),count=c.counts[selectedPage];
  $("generate").disabled=Boolean(times&&times.length===count);
  $("generate").textContent=times&&times.length===count?"✓ Ժամերը պատրաստ են":"✦ Գեներացնել ժամերը";
  $("regenerate").disabled=!times;$("copy").disabled=!times;
  const legacy=(data()?.legacyPages||[]).includes(String(selectedPage));
  $("schedule-status").textContent=times?(legacy?"Նախկին ժամերը պահպանված են։ Նոր տրամաբանությունը կիրառելու համար սեղմիր «Նորից գեներացնել»։":times.length===count?(storageOK?times.length+" ժամ պահպանված է։":times.length+" ժամ գեներացված է։ Պահպանումը դեռ չի հաստատվել։"):"Փոստերի քանակը փոխվել է։ Կիրառելու համար գեներացրու նոր ժամերը։"):"Գեներացրու ընտրված էջի "+count+" հրապարակման ժամերը։";
  const rows=$("schedule-rows");rows.replaceChildren();
  for(let i=0;i<(times?times.length:count);i++){
    const tr=el("tr"),postTd=el("td"),post=el("div","post-cell");post.append(el("span","post-number",String(i+1)),el("span","post-text","Փոստ "+(i+1)));postTd.append(post);
    const arm=el("td"),local=el("td");
    if(times){
      const localValue=P.at(times[i],c.zone),converted=P.armenia(times[i],date);
      local.append(el("span","local-strong",localValue.time));
      arm.append(el("span","am-time secondary-time",converted.time));
      if(converted.dayOffset)arm.append(el("span","day-shift",shifts(converted)+dateLabel(converted.date)));
    }else{local.append(el("span","am-time empty","—"));arm.append(el("span","am-time secondary-time empty","—"));}
    tr.append(postTd,local,arm);rows.append(tr);
  }
  const overview=$("overview-rows");overview.replaceChildren();
  for(let i=0;i<c.pageCount;i++){
    const t=timesFor(i),tr=el("tr",i===selectedPage?"current-row":"");
    tr.append(el("td","","Էջ "+(i+1)),el("td","",String(t?t.length:c.counts[i])));
    const td=el("td"),chips=el("div","time-chips");
    if(t)t.forEach(v=>{const a=P.armenia(v,date);chips.append(el("span","time-chip",a.time+(a.dayOffset?" ("+dateLabel(a.date)+")":"")));});else chips.append(el("span","empty-chip","Չգեներացված"));
    td.append(chips);tr.append(td);overview.append(tr);
  }
  const all=Array.from({length:c.pageCount},(_,i)=>timesFor(i));
  $("generate-all").disabled=all.every(Boolean);$("export").disabled=!all.some(Boolean);$("clear-day").disabled=!all.some(Boolean);
}
function generate(regenerate=false){
  const c=country(),old=timesFor(selectedPage),count=c.counts[selectedPage];
  if(old&&(!regenerate&&old.length===count))return;
  if(old&&!confirm("Այս էջի նախկին ժամերը կփոխվեն։ Եթե արդեն Facebook-ում պլանավորել ես փոստերը, անհրաժեշտ է այնտեղ ևս թարմացնել ժամերը։ Շարունակե՞լ։"))return;
  try{
    const next=P.generateForDay(dayPlan(),selectedPage,count,{regenerate});
    c.days[date]=next;save();render();notify(count+" հրապարակման ժամ գեներացվել է։");
  }catch(error){console.error(error);notify("Ժամերի գեներացումը չհաջողվեց։ Նախկին ժամերը չեն փոխվել։");}
}
$("country").addEventListener("change",e=>{state.selected=e.target.value;selectedPage=0;save();render();});
$("date").addEventListener("change",e=>{if(/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)){date=e.target.value;render();}});
$("page-count").addEventListener("change",e=>{const n=Number(e.target.value);if([1,2,3,4].includes(n)){country().pageCount=n;save();render();}});
$("post-count").addEventListener("change",e=>{const n=Number(e.target.value);if(isCount(n)){country().counts[selectedPage]=n;save();render();}});
$("generate").addEventListener("click",()=>generate(false));
$("regenerate").addEventListener("click",()=>generate(true));
$("generate-all").addEventListener("click",()=>{
  const c=country();let total=0;
  try{
    let next=dayPlan();
    for(let i=0;i<c.pageCount;i++)if(!next.times[i]){next=P.generateForDay(next,i,c.counts[i]);total+=c.counts[i];}
    c.days[date]=next;save();render();notify(total+" հրապարակման ժամ գեներացվել է։");
  }catch(error){console.error(error);notify("Ժամերի գեներացումը չհաջողվեց։ Նախկին ժամերը չեն փոխվել։");}
});
$("clear-day").addEventListener("click",()=>{
  if(!data()||!Object.keys(data().times||{}).length)return;
  if(!confirm(countryName(country())+" • "+dateLabel(date)+" — Մաքրե՞լ այս օրվա բոլոր էջերի գեներացված ժամերը։ Մյուս օրերն ու երկրները չեն փոփոխվի։ Սա Facebook-ում արդեն պլանավորված փոստերը չի ջնջի։"))return;
  delete country().days[date];save();render();notify("Այս օրվա ժամերը մաքրված են։");
});
async function copyText(value,message="Հայաստանի ժամերը պատճենված են։",promptMessage="Պատճենիր Հայաստանի ժամերը՝ Ctrl+C"){
  try{
    if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(value);
    else{const ta=el("textarea");ta.value=value;ta.style.position="fixed";ta.style.opacity="0";document.body.append(ta);ta.select();const ok=document.execCommand("copy");ta.remove();if(!ok)throw new Error("copy");}
    notify(message);
  }catch{window.prompt(promptMessage,value);}
}
$("copy").addEventListener("click",()=>{const t=timesFor(selectedPage);if(t){
  const groups=new Map();
  t.forEach(ep=>{const a=P.armenia(ep,date);if(!groups.has(a.date))groups.set(a.date,[]);groups.get(a.date).push(a.time);});
  if(groups.size===1&&groups.has(date))copyText(groups.get(date).join("\n"));
  else copyText([...groups].map(([d,times])=>dateLabel(d)+"\n"+times.join("\n")).join("\n\n"));
}});
$("export").addEventListener("click",()=>{
  const c=country(),rows=[P.csvRow(["Armenia date","Country","Time zone","Page","Post","Armenia time","Local date","Local time"])];
  for(let i=0;i<c.pageCount;i++)(timesFor(i)||[]).forEach((time,j)=>{
    const local=P.at(time,c.zone),arm=P.armenia(time,date);rows.push(P.csvRow([arm.date,countryName(c),c.zone,i+1,j+1,arm.time,local.date,local.time]));
  });
  const url=URL.createObjectURL(new Blob(["\uFEFF"+rows.join("\r\n")],{type:"text/csv;charset=utf-8"})),a=el("a");
  a.href=url;a.download="postplan-"+c.code+"-"+date+".csv";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notify("CSV-ն պատրաստ է։");
});
function updateZoneOptions(){
  const record=withCode($("new-country").value),selector=$("new-zone");selector.replaceChildren();
  (record?.zones||[]).forEach(zone=>selector.append(option(zone,zone.replaceAll("_"," "))));
  selector.disabled=!record;
  $("dialog-error").hidden=true;
}
function searchCountries(query=""){
  const selector=$("new-country"),previous=selector.value;
  const q=query.trim().toLocaleLowerCase();
  selector.replaceChildren();selector.append(option("","Ընտրիր երկիրը"));
  const matches=directory.filter(item=>!q||(item.name+" "+item.english+" "+item.code).toLocaleLowerCase().includes(q));
  matches.forEach(item=>selector.append(option(item.code,item.name===item.english?item.name:item.name+" ("+item.english+")")));
  selector.value=matches.some(item=>item.code===previous)?previous:matches.length===1?matches[0].code:"";
  updateZoneOptions();
  if(!matches.length){$("dialog-error").textContent="Երկիր չի գտնվել։ Փորձիր անգլերեն անունը։";$("dialog-error").hidden=false;}
}
$("add-country").addEventListener("click",()=>{
  $("country-search").value="";searchCountries();$("country-dialog").showModal();$("country-search").focus();
});
$("country-search").addEventListener("input",e=>searchCountries(e.target.value));
$("new-country").addEventListener("change",updateZoneOptions);
$("new-zone").addEventListener("change",()=>{$("dialog-error").hidden=true;});
for(const id of ["close-dialog","cancel-dialog"])$(id).addEventListener("click",()=>$("country-dialog").close());
$("country-form").addEventListener("submit",e=>{
  e.preventDefault();
  const code=$("new-country").value,zone=$("new-zone").value,existing=state.countries.find(c=>c.id===countryId(code,zone));
  if(existing){state.selected=existing.id;selectedPage=0;save();$("country-dialog").close();render();notify("Այս երկիրն արդեն ավելացված է։");return;}
  try{
    const c=newCountry(code,zone);state.countries.push(c);state.selected=c.id;selectedPage=0;save();$("country-dialog").close();render();notify("Երկիրն ավելացվել է։");
  }catch{$("dialog-error").textContent="Ընտրիր երկիրը և համապատասխան ժամային գոտին։";$("dialog-error").hidden=false;}
});
let profileDraft=null,editingType="work";
function readProfileFields(){
  if(!profileDraft)return;
  profileDraft[editingType]=Array.from({length:5},(_,i)=>$("start-"+i).value+"-"+$("end-"+i).value);
  profileDraft.weekend=Array.from({length:7},(_,i)=>i).filter(i=>$("off-"+i).checked);
}
function renderProfileFields(){
  $("profile-type").value=editingType;
  const target=$("window-fields");target.replaceChildren();
  profileDraft[editingType].forEach((range,i)=>{
    const row=el("div","window-field"),label=el("label","",slotNames[i]),start=el("input"),end=el("input");
    start.type=end.type="time";start.id="start-"+i;end.id="end-"+i;start.required=end.required=true;
    start.setAttribute("aria-label",slotNames[i]+" սկիզբ");end.setAttribute("aria-label",slotNames[i]+" ավարտ");
    const parts=range.split("-");start.value=parts[0]||"";end.value=parts[1]||"";label.htmlFor=start.id;
    row.append(label,start,end);target.append(row);
  });
  const weekend=$("weekend-days");weekend.replaceChildren();
  weekNames.forEach((day,i)=>{
    const label=el("label"),check=el("input");check.type="checkbox";check.id="off-"+i;check.checked=profileDraft.weekend.includes(i);
    label.append(check,el("span","",day));weekend.append(label);
  });
}
$("edit-profile").addEventListener("click",()=>{
  profileDraft=P.settings(country().profile);editingType=P.dayType(date,profileDraft);
  $("profile-country").textContent=countryName(country())+" • "+country().zone;
  $("profile-error").hidden=true;renderProfileFields();$("profile-dialog").showModal();
});
$("profile-type").addEventListener("change",e=>{readProfileFields();editingType=e.target.value;renderProfileFields();});
$("reset-profile").addEventListener("click",()=>{profileDraft=P.settings();renderProfileFields();$("profile-error").hidden=true;});
for(const id of ["close-profile","cancel-profile"])$(id).addEventListener("click",()=>$("profile-dialog").close());
$("profile-form").addEventListener("submit",e=>{
  e.preventDefault();readProfileFields();
  const invalid=!P.validWindows(profileDraft.work)?"work":!P.validWindows(profileDraft.rest)?"rest":null;
  if(invalid){editingType=invalid;renderProfileFields();$("profile-error").textContent="Միջակայքերը պետք է լինեն հերթականությամբ, չհամընկնեն, ունենան առնվազն 60 րոպե տևողություն և 5 րոպե բաց։";$("profile-error").hidden=false;return;}
  country().profile=P.settings(profileDraft);save();$("profile-dialog").close();render();notify("Երկրի ժամային կարգավորումները փոփոխվել են։");
});
// Cloud mode never silently falls back to a different local workspace.
if(cloudMode){
  if(!cloudToken||!Cloud.configured(config)){
    setSync("Ամպային պահպանումը չի միացել",!cloudToken?"Անձնական հղումը սխալ է։":"Supabase-ի կարգավորումները պետք է լրացնել cloud-config.js ֆայլում։","error");
  }else{
    cloudClient=Cloud.createClient(config,cloudToken);
    void readCloud();
  }
}else{
  // Preserve the original localStorage key and all saved dates.
  $("workspace").hidden=false;
  $("data-footer").textContent="Տվյալները պահպանվում են այս դիտարկիչում։ Ծրագիրն ինքնուրույն չի հրապարակում Facebook-ում։";
  save();render();
}
