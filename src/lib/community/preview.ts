import type { CommunityProposal, CommunityBranch, CommunityGateway, CommunityLeader, CommunityPost, CommunityReply, CommunityReport, CommunityWorkspace } from './types'
export type PreviewCommunityRole = 'student' | 'faculty' | 'university' | 'admin'
export const previewRoles: Record<PreviewCommunityRole,string> = { student:'Студент',faculty:'Голова факультету',university:'Голова СПУ',admin:'Адміністратор Xelay' }
const university='demo-knu',economics='demo-economics',law='demo-law'
const user=(role:PreviewCommunityRole)=>`demo-${role}`
export type CommunityPreviewState = { proposals:CommunityProposal[]; branches: CommunityBranch[]; posts: CommunityPost[]; replies: CommunityReply[]; reports: CommunityReport[]; leaders: CommunityLeader[]; receipts: Record<string,{id:string}>; reactions: Record<string,Record<string,string>>; follows: Record<string,string[]>; saved: Record<string,string[]>; shares: Record<string,string[]>; views: Record<string,string[]> }
export function createCommunityPreviewState(): CommunityPreviewState {
 const seeds = [
  ['ideas','Ідеї, які змінюють КНУ','Пропонуємо зміни, знаходимо підтримку і разом втілюємо задумане.','wine',null],
  ['spu','Запитай у СПУ','Відкрита розмова зі студентським парламентом університету.','blue',null],
  ['events','Зустрінемось на події','Концерти, дискусії, волонтерство. Плануємо й ділимося враженнями.','amber',null],
  ['teams','Знайди своїх','Команда для проєкту, партнер для навчання чи люди зі спільними інтересами.','green',null],
  ['economics','Наш економічний','Питання факультету, нові ініціативи та розмови між парами.','violet',economics],
  ['law','Слово правникам','Життя інституту, студентські ініціативи та питання до самоврядування.','blue',law],
 ] as const
 const branches:CommunityBranch[]=seeds.map(([id,title,description,color,academic_unit_id],i)=>({id,university_id:university,academic_unit_id,title,description,color,pinned:i===0,archived:false,version:1,created_at:'2026-12-01T12:00:00Z',faculty_name:academic_unit_id===economics?'Економічний факультет':academic_unit_id===law?'Навчально-науковий інститут права':null,can_manage:false,can_write:false,post_count:0,reply_count:0,participant_count:0}))
 const postSeeds=[
  ['ideas','А якщо відкрити простір для навчання ввечері?','Бібліотека закривається раніше, ніж закінчуються наші справи. Пропоную знайти аудиторію, де можна працювати над проєктами до 21:00. Хто хотів би долучитися?','Марія К.'],
  ['economics','Збираємо питання до зустрічі зі студпарламентом','У четвер поговоримо про життя факультету. Напишіть, що варто обговорити: від місць для відпочинку до студентських подій. Усі питання зберемо перед зустріччю.','Олексій М.'],
  ['teams','Шукаю команду на студентський кейс-чемпіонат','Нас уже двоє: аналітикиня та дизайнер. Потрібна людина, якій цікаві маркетинг і презентації. Досвід не обов’язковий, головне — бажання спробувати.','Софія Л.'],
  ['events','Зимовий благодійний ярмарок: що приготуємо?','Хочемо організувати невеликий ярмарок із випічкою, книжками та студентськими виробами. Давайте зберемо ідеї та розподілимо завдання.','Андрій В.'],
  ['spu','Як долучитися до команди студентського парламенту?','Хочу допомагати з університетськими подіями, але не знаю, з чого почати. Чи є відкриті зустрічі для нових учасників?','Тетяна Р.'],
  ['law','Пропонуємо зустріч із випускниками','Можна запросити випускників із різних сфер права та поговорити про першу роботу. Які напрями найбільше цікавлять?','Дмитро П.'],
 ]
 const posts:CommunityPost[]=postSeeds.map(([branch_id,title,body,author_name],i)=>({id:`post-${i}`,kind:i%2===0?'question':'discussion',branch_id,user_id:`author-${i}`,title,body,author_name,created_at:`2026-12-0${8-Math.floor(i/2)}T${12-i}:00:00Z`.replace('T9:','T09:').replace('T8:','T08:').replace('T7:','T07:'),pinned:i===0,locked:false,hidden:false,version:1,reply_count:0,can_manage:false}))
 const replies:CommunityReply[]=[{id:'reply-1',post_id:'post-0',user_id:'author-2',body:'Підтримую! Особливо перед дедлайнами. Можемо спочатку зібрати охочих і запропонувати конкретні дні.',author_name:'Софія Л.',created_at:'2026-12-08T13:00:00Z',hidden:false,version:1},{id:'reply-2',post_id:'post-0',user_id:'demo-university',body:'Візьмемо ідею в роботу. Напишіть, будь ласка, скільки людей і в які дні хотіли б користуватися простором.',author_name:'Голова СПУ',created_at:'2026-12-08T14:00:00Z',hidden:false,version:1},{id:'reply-3',post_id:'post-1',user_id:'demo-student',body:'Було б добре обговорити місце для групової роботи між парами.',author_name:'Тестовий студент',created_at:'2026-12-08T12:30:00Z',hidden:false,version:1}]
 return {proposals:[],branches,posts,replies,reports:[{id:'report-1',post_id:'post-1',reply_id:null,post_title:posts[1].title,reason:'Тестова скарга: перевірте, чи актуальна дата зустрічі.',created_at:'2026-12-08T13:00:00Z'}],leaders:[{id:'leader-faculty',user_id:'demo-faculty',name:'Голова економічного факультету',username:'faculty_head',role:'FACULTY_PARLIAMENT_HEAD',academic_unit_id:economics},{id:'leader-university',user_id:'demo-university',name:'Голова СПУ',username:'university_head',role:'UNIVERSITY_PARLIAMENT_HEAD',academic_unit_id:null}],receipts:{},reactions:{},follows:{},saved:{},shares:{},views:{}}
}
export function previewCommunityGateway(state:CommunityPreviewState,role:PreviewCommunityRole): CommunityGateway {
 const manage=(unit:string|null)=>role==='admin' || (role==='university' && state.leaders.some(l=>l.user_id===user(role))) || (role==='faculty' && unit===economics && state.leaders.some(l=>l.user_id===user(role)))
 const write=(b:CommunityBranch)=>!b.archived && (manage(b.academic_unit_id)||b.academic_unit_id===null||b.academic_unit_id===economics)
 const fail=()=>{throw new Error('COMMUNITY_FORBIDDEN')}
 const social=(id:string)=>({reactions:Object.values(state.reactions[id]||{}).reduce((a,e)=>({...a,[e]:(a[e]||0)+1}),{} as Record<string,number>),my_reaction:state.reactions[id]?.[user(role)]||null,view_count:state.views[id]?.length||0,share_count:state.shares[id]?.length||0,saved:(state.saved[user(role)]||[]).includes(id)})
 const score=(p:CommunityPost,sort:string)=>{if(!['recommended','popular'].includes(sort))return 0;const followed=(state.follows[user(role)]||[]).includes(p.branch_id),own=state.branches.find(b=>b.id===p.branch_id)?.academic_unit_id===economics;const reactions=Object.keys(state.reactions[p.id]||{}).length,authors=new Set(state.replies.filter(r=>r.post_id===p.id&&!r.hidden).map(r=>r.user_id)).size;return ((sort==='recommended'?(followed?12:0)+(own?6:0):0)+Math.log1p(reactions)*3+Math.log1p(authors)*2)/Math.pow(1+Math.max(0,Date.now()-Date.parse(p.created_at))/86400000/3,.7)}
 const enrichPost=(p:CommunityPost)=>({...p,...social(p.id),recommendation_reason:(state.follows[user(role)]||[]).includes(p.branch_id)?'Тема, за якою ви стежите':state.branches.find(b=>b.id===p.branch_id)?.academic_unit_id===economics?'Ваш факультет':'Обговорюють в університеті',reply_count:state.replies.filter(r=>r.post_id===p.id&&!r.hidden).length,can_manage:manage(state.branches.find(b=>b.id===p.branch_id)!.academic_unit_id)})
 return {
 async workspace(_university,branch,offset,_signal,sort='recommended',query=''){
  const branches=state.branches.map(b=>{const posts=state.posts.filter(p=>p.branch_id===b.id&&!p.hidden),replies=state.replies.filter(r=>posts.some(p=>p.id===r.post_id)&&!r.hidden);return {...b,followed:(state.follows[user(role)]||[]).includes(b.id),can_manage:manage(b.academic_unit_id),can_write:write(b),post_count:posts.length,reply_count:replies.length,participant_count:new Set([...posts,...replies].map(p=>p.user_id)).size}})
  const snapshot:CommunityWorkspace={can_propose:true,own_unit_id:economics,proposals:state.proposals.filter(p=>p.user_id===user(role)||manage(p.academic_unit_id)).map(p=>({...p,can_review:manage(p.academic_unit_id)})),university_id:university,is_admin:role==='admin',can_manage_university:manage(null),universities:[{id:university,name:'Київський національний університет імені Тараса Шевченка'}],units:[{id:economics,name:'Економічний факультет',can_manage:manage(economics)},{id:law,name:'Навчально-науковий інститут права',can_manage:manage(law)}],branches,posts:state.posts.filter(p=>(!branch||p.branch_id===branch)&&(!state.branches.find(b=>b.id===p.branch_id)?.archived||Boolean(branch))&&(!query||(p.title+' '+p.body).toLowerCase().includes(query.toLowerCase()))&&(sort!=='saved'||social(p.id).saved)&&(sort!=='unanswered'||(p.kind==='question'&&!state.replies.some(r=>r.post_id===p.id&&!r.hidden)))&&(!p.hidden||manage(branches.find(b=>b.id===p.branch_id)!.academic_unit_id))).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||score(b,sort)-score(a,sort)||b.created_at.localeCompare(a.created_at)).slice(offset,offset+40).map(enrichPost),reports:state.reports.filter(r=>manage(branches.find(b=>b.id===state.posts.find(p=>p.id===r.post_id)?.branch_id)!.academic_unit_id)),leaders:role==='admin'?state.leaders:[]}
  return structuredClone(snapshot)
 },
 async thread(id,offset){const p=state.posts.find(p=>p.id===id);if(!p)throw new Error('COMMUNITY_NOT_FOUND');const b=state.branches.find(b=>b.id===p.branch_id)!;if(p.hidden&&!manage(b.academic_unit_id))fail();return structuredClone({post:enrichPost(p),related:state.posts.filter(q=>!q.hidden&&(q.source_post_id===p.id||q.id===p.source_post_id)).map(q=>({id:q.id,title:q.title})),can_reply:write(b)&&!p.locked&&!p.hidden,replies:state.replies.filter(r=>r.post_id===id&&(!r.hidden||manage(b.academic_unit_id))).slice(offset,offset+50).map(r=>({...r,...social(r.id)}))})},
 async mutate(action,payload,requestId){
  const receipt=state.receipts[`${role}:${requestId}`];if(receipt)return receipt
  const text=(key:string)=>String(payload[key]||'');let id:string=crypto.randomUUID()
  if(action==='propose_branch'){
   const unit=text('academic_unit_id')||null;if(unit&&unit!==economics&&!manage(unit))fail();
   state.proposals.unshift({id,university_id:university,academic_unit_id:unit,user_id:user(role),title:text('title'),description:text('description'),status:'pending',version:1,created_at:new Date().toISOString(),faculty_name:unit?'Економічний факультет':null,author_name:previewRoles[role],can_review:false});
  }else if(action==='review_proposal'){
   const p=state.proposals.find(p=>p.id===payload.id);if(!p||!manage(p.academic_unit_id))fail();if(p!.version!==payload.version||p!.status!=='pending')throw new Error('COMMUNITY_CHANGED');
   p!.status=payload.approve?'approved':'rejected';p!.resolution=text('reason');p!.version++;if(payload.approve){p!.branch_id=id;state.branches.push({id,university_id:university,academic_unit_id:p!.academic_unit_id,title:p!.title,description:p!.description,color:'wine',pinned:false,archived:false,version:1,created_at:new Date().toISOString(),faculty_name:p!.faculty_name,can_manage:false,can_write:false,post_count:0,reply_count:0,participant_count:0})}id=p!.id;
  }else if(['follow','save','share','view','react'].includes(action)){
   const pid=text('post_id'),p=state.posts.find(p=>p.id===pid),b=state.branches.find(b=>b.id===(action==='follow'?payload.branch_id:p?.branch_id));if(!b||(action!=='follow'&&(!p||p.hidden)))fail();
   if(action==='react'){if(!write(b!))fail();const target=text('reply_id')||pid;if(payload.reply_id&&!state.replies.some(r=>r.id===target&&r.post_id===pid&&!r.hidden))fail();state.reactions[target]||={};if(payload.emoji)state.reactions[target][user(role)]=text('emoji');else delete state.reactions[target][user(role)];}
   else {const store=action==='follow'?state.follows:action==='save'?state.saved:action==='share'?state.shares:state.views;const key=action==='follow'||action==='save'?user(role):pid;const value=action==='follow'?b!.id:action==='save'?pid:user(role)+(action==='view'?new Date().toISOString().slice(0,10):'');store[key]=(store[key]||[]).filter(v=>v!==value);if(payload.enabled!==false)store[key].push(value)}
  }else if(action==='grant_role'||action==='revoke_role'){
   if(role!=='admin')fail()
   if(action==='revoke_role')state.leaders=state.leaders.filter(l=>l.id!==payload.id)
   else {const username=text('username').replace(/^@/,'');if(!['faculty_head','university_head','demo_student'].includes(username))throw new Error('COMMUNITY_PROFILE_SCOPE');state.leaders.push({id,user_id:username==='faculty_head'?'demo-faculty':username==='university_head'?'demo-university':'demo-student',name:username,username,role:payload.academic_unit_id?'FACULTY_PARLIAMENT_HEAD':'UNIVERSITY_PARLIAMENT_HEAD',academic_unit_id:text('academic_unit_id')||null})}
  }else if(action==='create_branch'){
   const unit=text('academic_unit_id')||null;if(!manage(unit))fail()
   state.branches.push({id,university_id:university,academic_unit_id:unit,title:text('title'),description:text('description'),color:(text('color')||'wine') as CommunityBranch['color'],pinned:false,archived:false,version:1,created_at:new Date().toISOString(),faculty_name:unit===economics?'Економічний факультет':unit?'Навчально-науковий інститут права':null,can_manage:false,can_write:false,post_count:0,reply_count:0,participant_count:0})
  }else if(action==='update_branch'){
   const b=state.branches.find(b=>b.id===payload.id);if(!b||!manage(b.academic_unit_id))fail();if(b!.version!==payload.version)throw new Error('COMMUNITY_CHANGED');for(const key of ['title','description','color','pinned','archived'] as const)if(key in payload)Object.assign(b!,{[key]:payload[key]});b!.version++;id=b!.id
  }else if(action==='create_post'){
   const b=state.branches.find(b=>b.id===payload.branch_id);if(!b||!write(b))fail();if(payload.source_post_id&&!state.posts.some(p=>p.id===payload.source_post_id&&p.branch_id===b!.id&&!p.hidden))fail();state.posts.unshift({id,kind:text('kind')||'discussion',source_post_id:text('source_post_id')||null,source_reply_id:text('source_reply_id')||null,branch_id:b!.id,user_id:user(role),title:text('title'),body:text('body'),author_name:previewRoles[role],created_at:new Date().toISOString(),pinned:false,locked:false,hidden:false,version:1,reply_count:0,can_manage:false})
  }else if(action==='resolve_report'){
   const r=state.reports.find(r=>r.id===payload.id),p=state.posts.find(p=>p.id===r?.post_id),b=state.branches.find(b=>b.id===p?.branch_id);if(!b||!manage(b.academic_unit_id))fail();state.reports=state.reports.filter(r=>r.id!==payload.id)
  }else{
   const p=state.posts.find(p=>p.id===payload.post_id),b=state.branches.find(b=>b.id===p?.branch_id);if(!p||!b)fail()
   if(action==='reply'){if(!write(b!)||p!.hidden||p!.locked)fail();const parent=state.replies.find(r=>r.id===payload.parent_id&&r.post_id===p!.id&&!r.hidden);if(payload.parent_id&&(!parent||(parent.depth||0)>=8))fail();state.replies.push({id,parent_id:parent?.id||null,depth:parent?(parent.depth||0)+1:0,post_id:p!.id,user_id:user(role),body:text('body'),author_name:previewRoles[role],created_at:new Date().toISOString(),hidden:false,version:1})}
   else if(action==='report'){state.reports.push({id,post_id:p!.id,reply_id:text('reply_id')||null,post_title:p!.title,reason:text('reason'),created_at:new Date().toISOString()})}
   else if(action==='moderate_post'){if(!manage(b!.academic_unit_id))fail();if(p!.version!==payload.version)throw new Error('COMMUNITY_CHANGED');for(const key of ['pinned','locked','hidden'] as const)if(key in payload)Object.assign(p!,{[key]:payload[key]});p!.version++;id=p!.id}
   else if(action==='moderate_reply'){if(!manage(b!.academic_unit_id))fail();const r=state.replies.find(r=>r.id===payload.reply_id&&r.post_id===p!.id);if(!r||r.version!==payload.version)throw new Error('COMMUNITY_CHANGED');r.hidden=Boolean(payload.hidden);r.version++;id=r.id}
   else throw new Error('COMMUNITY_INVALID')
  }
  return state.receipts[`${role}:${requestId}`]={id}
 }
 }
}
