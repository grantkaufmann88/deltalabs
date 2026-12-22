import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers.mjs';
import {uid} from '../src/store.mjs';
import {claudeRequest,claudeOutput} from '../src/claude.mjs';

test('Claude web search is opt-in, bounded and retains source citations',()=>{
  const config={anthropicKey:'fake',anthropicModel:'test'};
  const args={instructions:'Answer with sources.',tools:[],input:[{role:'user',content:'Look this up.'}]};
  assert.equal(JSON.parse(claudeRequest(config,args).body).tools.length,0);
  const body=JSON.parse(claudeRequest(config,{...args,webSearch:true,webSearchLimit:1}).body);
  assert.deepEqual(body.tools,[{type:'web_search_20250305',name:'web_search',max_uses:1}]);
  const output=claudeOutput({content:[{type:'text',text:'A sourced answer.',citations:[{url:'https://example.org/source',title:'Official source'}]}]});
  assert(output[0].content.some(c=>c.text.includes('https://example.org/source')));
});

test('Claude-only assistant executes bounded tools and replays native content without duplicate calls',async t=>{
  let turn=0;
  const f=await fixture(t,{env:{AI_PROVIDER:'anthropic',ANTHROPIC_API_KEY:'fake-claude-key',OPENAI_API_KEY:''},fetcher:async(url,init)=>{
    assert(!String(url).includes('api.openai.com'),'Claude chat must not call OpenAI');
    if(!String(url).endsWith('/v1/messages'))return;
    assert.equal(init.headers['x-api-key'],'fake-claude-key');
    const body=JSON.parse(init.body);
    assert(body.tools.some(x=>x.name==='list_tasks'&&x.input_schema.type==='object'));
    if(++turn===1)return Response.json({stop_reason:'tool_use',content:[{type:'text',text:'Checking tasks.'},{type:'tool_use',id:'tool-1',name:'list_tasks',input:{}}]});
    const uses=body.messages.flatMap(m=>m.content).filter(x=>x.type==='tool_use');
    assert.equal(uses.length,1);
    const last=body.messages.at(-1);
    assert.equal(last.role,'user');
    assert.equal(last.content[0].tool_use_id,'tool-1');
    assert(Array.isArray(JSON.parse(last.content[0].content)));
    return Response.json({stop_reason:'end_turn',content:[{type:'text',text:'Your tasks are checked.'}]});
  }});
  assert.equal(f.config.assistantReady,true);
  assert(f.agents.enqueue('grant','grant','private','Check tasks.').id);
  const result=await f.agents.run({owner:'grant',actor:'grant',channel:'private',agent:'lead',jobId:uid()},'Check tasks.');
  assert.equal(result,'Your tasks are checked.');
  assert.equal(turn,2);
});

test('Claude truncated tool calls never execute',async t=>{
  const f=await fixture(t,{env:{AI_PROVIDER:'anthropic',ANTHROPIC_API_KEY:'fake',OPENAI_API_KEY:''},fetcher:async url=>String(url).endsWith('/v1/messages')?Response.json({stop_reason:'max_tokens',content:[{type:'tool_use',id:'cutoff',name:'create_task',input:{title:'Do not create'}}]}):undefined});
  await assert.rejects(f.agents.run({owner:'grant',actor:'grant',channel:'private',agent:'lead',jobId:uid()},'Check tasks.'),/stopped before completing/);
  assert.equal(f.s.get('SELECT 1 FROM tasks WHERE title=?','Do not create'),undefined);
});
