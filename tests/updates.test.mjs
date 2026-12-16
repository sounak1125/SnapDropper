import test from "node:test";
import assert from "node:assert/strict";
import {newer, setupUpdates} from "../extension/updates.js";

test("version checks are numeric and ignore unsupported tags", () => {
  for (const v of ["1.9.9","1.10.0","1.11.0-beta","v2.0.0","2.0"]) assert(!newer(v,"1.10.0"));
  assert(newer("1.10.0","1.9.9"));
  assert(newer("2.0.0","1.10.0"));
});

test("install checks, hourly alarm, manual install, transfer guard, retry and reload", async () => {
  let state, next, alarm, sendReply, reloaded = false, idle = false, connections=0;
  const event = () => ({addListener(fn) { this.fire=fn; }});
  globalThis.chrome = {
    storage:{local:{get:async()=>({updateInfo:state}),set:async obj=>{state=obj.updateInfo}}},
    runtime:{
      getManifest:()=>({version:"1.1.0"}),onInstalled:event(),onStartup:event(),
      sendNativeMessage:async()=>next,
      reload:()=>reloaded=true,
      connectNative:()=> {
        connections++;
        return {onMessage:{addListener:fn=>sendReply=fn},onDisconnect:event(),disconnect(){},
          postMessage:m=>assert.deepEqual(m,{type:"installUpdate",version:"1.2.0",reportProgress:true})};
      }
    },
    alarms:{get:async()=>alarm,create:async(name,data)=>{alarm={name,...data}},onAlarm:event()}
  };
  const updates=setupUpdates("test",()=>idle);
  await updates.loaded;
  next={type:"release",managed:true,version:"1.1.0"};
  chrome.runtime.onInstalled.fire();
  const settle=()=>new Promise(r=>setImmediate(r));
  await settle();
  assert.equal(alarm.periodInMinutes,60);
  assert.equal(state.available,false);
  next={...next,version:"1.2.0",notes:"Change log"};
  chrome.alarms.onAlarm.fire(alarm);
  await settle();
  assert.equal(state.notes,"Change log");
  assert(state.available);
  next=null;
  chrome.runtime.onStartup.fire();
  await settle();
  assert(state.error && state.available);
  await updates.install("1.2.0");
  assert.match(state.error,/Wait/);
  idle=true;
  await updates.install("9.0.0");
  assert.equal(connections,0);
  await updates.install("1.2.0");
  assert(updates.blocked);
  assert.equal(state.percent,0);
  for (const percent of [16,52,47,101]) sendReply({type:"updateProgress",stage:"download",percent});
  assert.equal(state.percent,52);
  assert(updates.blocked);
  sendReply({type:"updateProgress",stage:"verify",percent:100});
  assert.equal(state.percent,100);
  assert.match(state.busy,/Verifying/);
  sendReply({type:"error",message:"Verification failed"});
  assert.equal(state.percent,null);
  assert(!updates.blocked);
  await updates.install("1.2.0");
  assert.equal(state.percent,0);
  sendReply({type:"updateProgress",stage:"install",percent:100});
  assert.match(state.busy,/Installing/);
  sendReply({type:"installed",version:"1.2.0"});
  assert(state.installed && updates.blocked);
  await updates.reload();
  assert(reloaded);
});
