// Shared normalization for the local Telegram news receiver. No credentials here.
export const CHANNEL_ID = -1003902949000;
export const MODES = ['automatic', 'review', 'hashtag'];
function richText(value: any, depth=0): string {
  if(depth>20)return '';
  if(typeof value==='string')return value;
  if(Array.isArray(value))return value.map(v=>richText(v,depth+1)).join('');
  if(!value||typeof value!=='object')return '';
  return richText(value.text ?? value.alternative_text ?? '',depth+1);
}
function contentBlocks(message: any) {
  const result: any[]=[];
  const photoBlock=photo=>{const p=Array.isArray(photo)?photo[photo.length - 1]:null;return p?.file_id?{type:'photo',photo:{fileId:p.file_id,uniqueId:p.file_unique_id,size:p.file_size||0}}:null;};
  const visit=(blocks,depth=0)=>{
    if(depth>15||!Array.isArray(blocks))return;
    for(const b of blocks.slice(0,300)) {
      if(!b||typeof b!=='object')continue;
      if(b.type==='photo'){const p=photoBlock(b.photo);if(p)result.push(p);}
      else if(['video','animation','document','audio'].includes(b.type))result.push({type:'external',mediaType:b.type,size:b[b.type]?.file_size||0});
      const text=richText(b.text);if(text)result.push({type:'text',text});
      const caption=richText(b.caption);if(caption)result.push({type:'text',text:caption});
      visit(b.blocks,depth+1);
    }
  };
  if(message.rich_message?.blocks)visit(message.rich_message.blocks);
  else {
    const text=message.text||message.caption;if(text)result.push({type:'text',text:String(text)});
    const photo=photoBlock(message.photo);if(photo)result.push(photo);
    if(message.video||message.document||message.animation||message.audio)result.push({type:'external',mediaType:message.video?'video':'file'});
  }
  return result;
}
export function emptyState(): any { return { version: 1, mode: 'automatic', paused: false, offset: 0, posts: {}, lastSuccess: null }; }
export function applyUpdates(previous: any, updates: any[], now = Date.now()) {
  const state = structuredClone(previous);
  if (state.paused) return state;
  for (const update of updates) {
    if (!Number.isSafeInteger(update.update_id)) continue;
    const message = update.channel_post || update.edited_channel_post;
    // Advance only after the caller durably persists the returned batch.
    state.offset = Math.max(state.offset, update.update_id + 1);
    if (!message || message.chat?.id !== CHANNEL_ID || message.chat?.type !== 'channel'
      || !Number.isSafeInteger(message.message_id) || !Number.isFinite(message.date)) continue;
    const key = String(CHANNEL_ID) + ':' + (message.media_group_id ? 'album:' + message.media_group_id : message.message_id);
    const post = state.posts[key] || { key, messages: {}, firstReceivedAt: now, status: 'pending', manuallyEdited: false };
    const old = post.messages[message.message_id];
    const revision = message.edit_date || message.date;
    if (old && (old.revision > revision || old.revision === revision && old.parserVersion === 2)) continue;
    const blocks=contentBlocks(message);
    const text=blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n\n').slice(0,16000);
    const photos=blocks.filter(b=>b.type==='photo').map(b=>b.photo);
    post.messages[message.message_id] = { id: message.message_id, revision, text, blocks, photos, parserVersion:2,
      photo: photos[0]||null,
      hasOtherMedia: blocks.some(b=>b.type==='external'),
      unsupported: !blocks.length,
      fieldNames: Object.keys(message).filter(k => !['chat', 'from', 'sender_chat'].includes(k)) };
    post.changedAt = now;
    post.readyAt = now + (message.media_group_id ? 2500 : 0);
    post.needsReview = !!post.manuallyEdited;
    const parts = Object.values<any>(post.messages).sort((a,b) => a.id-b.id);
    const body = parts.map(p => p.text).filter(Boolean).join('\n\n');
    const hashtag = /(^|\s)#xelay(?=$|[\s.,!?:;])/iu.test(body);
    if (!post.manuallyEdited) {
      post.body = body;
      post.title = (body.split(/\r?\n/).find(l => l.trim()) || 'Новина Xelay').slice(0, 180);
      post.excerpt = body.slice(0, 280);
      post.status = parts.every(p => p.unsupported) ? 'unsupported'
        : state.mode === 'review' ? 'pending' : state.mode === 'hashtag' && !hashtag ? 'skipped' : 'ready';
    }
    post.sourceUrl = 'https://t.me/xelayknu/' + parts[0].id;
    post.scope = 'platform';
    post.university_id = null;
    post.academic_unit_id = null;
    state.posts[key] = post;
  }
  state.lastSuccess = new Date(now).toISOString();
  return state;
}
export function publicState(state: any, now = Date.now()) {
  return { mode: state.mode, paused: state.paused, lastSuccess: state.lastSuccess,
    posts: Object.values<any>(state.posts).filter(p=>p.readyAt<=now).map(p=>({
      key:p.key,title:p.title,body:p.body,
      status: !p.body?.trim() && Object.values<any>(p.messages).every(m=>!m.photo&&!m.hasOtherMedia) ? 'unsupported' : p.status,
      sourceUrl:p.sourceUrl,scope:p.scope,
      blocks:Object.values<any>(p.messages).sort((a,b)=>a.id-b.id).flatMap(m=>(m.blocks||[]).map(b=>b.type==='photo'?{type:'photo',src:b.photo.localPath||null}:b.type==='text'?{type:'text',text:b.text}:{type:'external',mediaType:b.mediaType,size:b.size})),
      needsReview:p.needsReview,images:Object.values<any>(p.messages).flatMap(m=>(m.photos||[m.photo]).filter(Boolean).flatMap(photo=>photo.localPath?[photo.localPath]:[])),photoCount:Object.values<any>(p.messages).reduce((n,m)=>n+(m.photos||[m.photo]).filter(Boolean).length,0),
      mediaLinks:Object.values<any>(p.messages).filter(m=>m.hasOtherMedia).length
    })).reverse() };
}
