// Adapt the bounded agent loop; tool permissions stay in agents.mjs.
export function claudeRequest(config, { instructions, tools, input, webSearch=false, webSearchLimit=3 }, signal) {
  const messages=[];
  function append(role,content) {
    if(messages.at(-1)?.role===role) messages.at(-1).content.push(...content);
    else messages.push({role,content});
  }
  for(const item of input) {
    if(item.claudeReplaySkip) continue;
    if(item.claudeContent) append('assistant',item.claudeContent);
    else if(item.type==='function_call') append('assistant',[{type:'tool_use',id:item.call_id,name:item.name,input:JSON.parse(item.arguments)}]);
    else if(item.type==='function_call_output') append('user',[{type:'tool_result',tool_use_id:item.call_id,content:item.output}]);
    else if(item.role) {
      const text=typeof item.content==='string'?item.content:(item.content || []).map(c=>c.text || '').join('\n');
      if(text) append(item.role==='assistant'?'assistant':'user',[{type:'text',text}]);
    }
  }
  return {method:'POST',headers:{'x-api-key':config.anthropicKey,'anthropic-version':'2023-06-01','Content-Type':'application/json'},
    body:JSON.stringify({model:config.anthropicModel,max_tokens:3000,system:instructions,messages,tools:[...tools.map(t=>({name:t.name,description:t.description,input_schema:t.parameters})),...(webSearch?[{type:'web_search_20250305',name:'web_search',max_uses:webSearchLimit}]:[])]}),signal};
}
export function claudeOutput(data) {
  const blocks=data.content || [];
  const citations=blocks.filter(b=>b.type==='text').flatMap(b=>b.citations || []).filter(c=>c.url&&/^https?:\/\//.test(c.url));
  const sources=[...new Map(citations.map(c=>[c.url,c])).values()];
  const sourceText=sources.length?'\n\nSources:\n'+sources.map(c=>`${c.title || 'Source'}: ${c.url}`).join('\n'):'';
  // Replay native blocks, including signed thinking, once on subsequent turns.
  return [{type:'message',role:'assistant',claudeContent:blocks,content:[...blocks.filter(b=>b.type==='text').map(b=>({type:'output_text',text:b.text})),...(sourceText?[{type:'output_text',text:sourceText}]:[])]},
    ...blocks.filter(b=>b.type==='tool_use').map(b=>({type:'function_call',call_id:b.id,name:b.name,arguments:JSON.stringify(b.input),claudeReplaySkip:true}))];
}
