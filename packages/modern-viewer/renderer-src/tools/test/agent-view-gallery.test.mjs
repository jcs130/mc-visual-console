import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAgentViews,agentViewCaption,installAgentViewGallery} from '../../src/modern-viewer/agent-view-gallery.js';
import {EventEmitter} from 'node:events';
import {Element,shell} from './fixtures/native-console-dom.mjs';
const row={id:'abcdefff-1234-1234-1234-123456789012',url:'/agent-views/abcdefff-1234-1234-1234-123456789012.png',
  capturedAt:'2026-10-13T12:41:36.430Z',position:{x:12.5,y:74,z:13.5},mode:'third',delivery:'host-event'};
test('gallery only uses matching same-origin capture routes and finite recorded positions',()=>{
  const payload={schema:'mc-agent-views/v1',images:[row,{...row,url:'https://example.com/x.png'},
    {...row,url:'file:///private.png'},{...row,position:{x:NaN,y:74,z:0}},{...row,capturedAt:'yesterday'}]};
  assert.equal(normalizeAgentViews(payload).length,1);
  assert.deepEqual(normalizeAgentViews({...payload,schema:'unknown'}),[]);
});
test('image capture and host delivery are not labelled as model receipt',()=>{
  assert.match(agentViewCaption(row),/已交给宿主.*模型接收未核验/);
  assert.match(agentViewCaption({...row,delivery:'captured'}),/拍摄完成.*模型接收未核验/);
  assert.match(agentViewCaption({...row,delivery:'failed'}),/失败/);
});
test('godview/drone captures preserve VLM review status, summary text, and target/camera coordinates',()=>{
  const droneRow={...row,mode:'godview',reviewStatus:'completed',reviewText:'屋顶上方存在悬空木板平台。',
    target:[21,67,13],cameraAt:[36,78,28],purpose:'build_critique',layout:'hero'};
  const [norm]=normalizeAgentViews({schema:'mc-agent-views/v1',images:[droneRow]});
  assert.equal(norm.reviewStatus,'completed');
  assert.equal(norm.reviewText,'屋顶上方存在悬空木板平台。');
  assert.deepEqual(norm.target,[21,67,13]);
  assert.deepEqual(norm.cameraAt,[36,78,28]);
  assert.match(agentViewCaption(norm),/上帝\/无人机.*自由机位.*VLM 已分析/);
  assert.match(agentViewCaption({...norm,reviewStatus:'pending'}),/VLM 分析中/);
});
test('gallery hides raw failed-provider output',()=>{
  const [capture]=normalizeAgentViews({schema:'mc-agent-views/v1',images:[{
    ...row,reviewStatus:'failed',reviewText:'synthetic internal provider detail',
  }]});
  assert.equal(capture.reviewText,undefined);
  assert.match(agentViewCaption(capture),/VLM 分析失败/);
});
test('PiP opts in on the current viewer path and does not retain disconnected images',async t=>{
  const document=shell(),window=new Element('window',document),socket=new EventEmitter(),requests=[];
  document.baseURI='https://viewer.example/session/';
  window.fetch=async url=>{
    requests.push(url);
    return {ok:true,json:async()=>({schema:'mc-agent-views/v1',images:[row]})};
  };
  const view=installAgentViewGallery({document,window,socket});
  t.after(()=>view.dispose());
  const pip=document.querySelector('#agent-vlm-pip');
  assert.equal(pip.hidden,true);
  socket.emit('agentViewsUpdated');
  assert.deepEqual(requests,[]);
  const button=document.querySelector('.agent-views-panel').querySelector('button');
  assert.equal(button.textContent,'显示观察小窗');
  button.dispatch('click',{});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pip.hidden,false);
  assert.deepEqual(requests,['https://viewer.example/session/agent-views']);
  assert.equal(pip.querySelector('img').src,`https://viewer.example/session${row.url}`);
  socket.emit('disconnect');
  assert.equal(pip.querySelector('img').getAttribute('src'),null);
  assert.equal(pip.dataset.reviewStatus,'idle');
});
