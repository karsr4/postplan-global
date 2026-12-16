(function(root){
  "use strict";
  const tokenPattern=/^[a-f0-9]{64}$/;
  function tokenFromHash(hash){
    const raw=new URLSearchParams(String(hash||"").replace(/^#/,"")).get("workspace");
    return raw===null?null:tokenPattern.test(raw)?raw:"";
  }
  function configured(config){
    try {
      const u=new URL(config?.url);
      return u.protocol==="https:" && /^[a-z0-9-]+\.supabase\.co$/i.test(u.hostname) &&
        u.pathname==="/"&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash &&
        /^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishableKey||"");
    }catch{return false;}
  }
  // JSONB may reorder object properties; compare values instead of wire ordering.
  function canonical(v){
    if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";
    if(v&&typeof v==="object")return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";
    return JSON.stringify(v);
  }
  function createClient(config,token,fetcher=globalThis.fetch){
    if(!configured(config)||!tokenPattern.test(token))throw new Error("invalid config or workspace");
    const base=config.url.replace(/\/+$/,"")+"/rest/v1/rpc/";
    async function request(name,body){
      const res=await fetcher(base+name,{
        method:"POST",credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer",
        headers:{"apikey":config.publishableKey,"Content-Type":"application/json","Accept":"application/json"},
        body:JSON.stringify({p_token:token,...body}),signal:AbortSignal.timeout(15000)
      });
      if(!res.ok)throw new Error("cloud request failed: "+res.status);
      const result=await res.json();
      if(!result||typeof result.status!=="string")throw new Error("invalid cloud response");
      return result;
    }
    return {
      load:()=>request("postplan_workspace_read",{}),
      save:(revision,state)=>request("postplan_workspace_write",{p_revision:revision,p_state:state})
    };
  }
  const api={tokenFromHash,configured,canonical,createClient};
  if(typeof module==="object"&&module.exports)module.exports=api;else root.PostPlanCloud=api;
})(typeof globalThis!=="undefined"?globalThis:this);
