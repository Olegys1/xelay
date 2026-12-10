const $=id=>document.getElementById(id);let initial=true,signature='';
const labels={unsupported:'Формат не розпізнано — потрібна перевірка',pending:'Очікує перевірки',ready:'Готово до імпорту',skipped:'Пропущено: немає #xelay'};
function sourceLink(post,label){const a=document.createElement('a');a.href=post.sourceUrl;a.target='_blank';a.rel='noopener noreferrer';a.textContent=label;return a;}
async function refresh(){try{
 const r=await fetch('/state');if(!r.ok)throw Error();const s=await r.json();
 $('status').textContent=s.error||(s.paused?'Прийом призупинено':s.lastSuccess?'З’єднання працює · '+new Date(s.lastSuccess).toLocaleTimeString('uk-UA'):'Очікуємо з’єднання');
 if(initial){$('mode').value=s.mode;$('paused').checked=s.paused;initial=false;}
 $('count').textContent=s.posts.length;const next=JSON.stringify(s.posts);if(next===signature)return;signature=next;$('posts').replaceChildren();
 if(!s.posts.length){const p=document.createElement('p');p.className='empty';p.textContent='Очікуємо наступну публікацію каналу';$('posts').append(p);}
 for(const post of s.posts){
  const card=document.createElement('article');const status=document.createElement('small');status.textContent=labels[post.status]||post.status;
  const title=document.createElement('h3');title.textContent=post.title;card.append(status,title);
  const blocks=post.blocks?.length?post.blocks:[{type:'text',text:post.body}];
  for(const b of blocks){
   if(b.type==='text'){const p=document.createElement('p');p.textContent=b.text;card.append(p);}
   else if(b.type==='photo'&&b.src){const img=document.createElement('img');img.src=b.src;img.alt='Фото з публікації Xelay';img.loading='lazy';card.append(img);}
   else if(b.type==='external'){const p=document.createElement('p');p.className='external-media';p.append(sourceLink(post,b.mediaType==='video'?'▶ Переглянути відео у Telegram':'Відкрити медіа у Telegram'));if(b.size){const note=document.createElement('small');note.textContent=' · '+(b.size/1048576).toFixed(1)+' МБ · файл не скопійовано';p.append(note);}card.append(p);}
  }
  card.append(sourceLink(post,'Оригінал у Telegram ↗'));$('posts').append(card);
 }
}catch{$('status').textContent='Локальний приймач недоступний';}}
$('save').onclick=async()=>{$('save').disabled=true;try{const r=await fetch('/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:$('mode').value,paused:$('paused').checked})});$('feedback').textContent=r.ok?'Налаштування збережено':r.status===409?'Триває отримання новин. Спробуйте ще раз.':'Не вдалося зберегти';}catch{$('feedback').textContent='Немає зв’язку з локальним приймачем';}finally{$('save').disabled=false;refresh();}};refresh();setInterval(refresh,5000);
