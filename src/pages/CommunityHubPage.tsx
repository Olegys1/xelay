import { useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { CommunityHub } from '../components/community/CommunityHub'
import { communityGateway } from '../lib/community/gateway'
import { AuthModal } from '../components/AuthModal'
import { AdminSecurityGate } from '../components/AdminSecurityGate'
import { CommunityPage as LegacyCommunityPage } from './CommunityPage'
export function CommunityHubPage() {
 const { authUser, xelayUser, authReadEpoch, authReadBlocked } = useAuth()
 const [login,setLogin]=useState(false),[legacy,setLegacy]=useState(false)
 const gateway=useMemo(()=>communityGateway(authUser?.id || null),[authUser?.id,authReadEpoch])
 if(authReadBlocked) return <p role="status" className="p-8 text-center">Перевіряємо доступ…</p>
 return <>{legacy ? <><button className="m-6 rounded-lg border p-3" onClick={()=>setLegacy(false)}>← Нова спільнота</button><LegacyCommunityPage/></> : <AdminSecurityGate><CommunityHub key={`${authUser?.id || 'guest'}:${authReadEpoch}:${xelayUser?.academicUnitId || ''}`} gateway={gateway} userId={authUser?.id || null} unitId={xelayUser?.academicUnitId || null} onLogin={()=>setLogin(true)} onLegacy={()=>setLegacy(true)}/></AdminSecurityGate>} {login && <AuthModal onClose={()=>setLogin(false)}/>}</>
}
