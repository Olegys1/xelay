import { useEffect, useMemo, useRef, useState } from 'react'
import { CommunityHub } from './CommunityHub'
import { createCommunityPreviewState, previewCommunityGateway, previewRoles, type PreviewCommunityRole } from '../../lib/community/preview'
export function LocalCommunityHubPreview() {
 const [role,setRole]=useState<PreviewCommunityRole>('student'),[theme,setTheme]=useState('winter-dark'),[revision,setRevision]=useState(0)
 const state=useRef(createCommunityPreviewState())
 const gateway=useMemo(()=>previewCommunityGateway(state.current,role),[role,revision])
 useEffect(()=>{document.documentElement.classList.toggle('dark',theme.endsWith('dark'));return()=>document.documentElement.classList.remove('dark')},[theme])
 return <>{theme.startsWith('winter')&&<span hidden className="winter-theme-skin" aria-hidden="true"/>}<div className="cm-preview-toolbar"><strong>Локальний перегляд</strong><label>Роль<select value={role} onChange={e=>setRole(e.target.value as PreviewCommunityRole)}>{Object.entries(previewRoles).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><label>Тема<select value={theme} onChange={e=>setTheme(e.target.value)}><option value="winter-light">Зимовий день</option><option value="winter-dark">Зимова ніч</option><option value="light">Світла</option><option value="dark">Темна</option></select></label><button onClick={()=>{state.current=createCommunityPreviewState();setRevision(v=>v+1)}}>Почати заново</button><span>Приклади в пам’яті сторінки. Робочу базу не змінюємо.</span></div><CommunityHub key={`${role}:${revision}`} gateway={gateway} userId={`demo-${role}`} unitId="demo-economics" roleLabel={previewRoles[role]}/></>
}
