import { supabase } from '../supabase'
import type { CommunityGateway, CommunityWorkspace, CommunityThread } from './types'
export function communityGateway(userId: string | null): CommunityGateway {
 return {
  async workspace(university, branch, offset, signal, sort = 'recommended', query = '') {
   let call = supabase.rpc('xelay_community_workspace', { p_university_id: university, p_branch_id: branch, p_offset: offset, p_sort: sort, p_query: query })
   if (signal) call = call.abortSignal(signal)
   const { data, error } = await call
   if (error) throw error
   if (!data || !Array.isArray(data.branches) || !Array.isArray(data.posts)) throw new Error('COMMUNITY_INVALID')
   return data as CommunityWorkspace
  },
  async thread(id, offset, signal) {
   let call = supabase.rpc('xelay_community_thread', { p_post_id: id, p_offset: offset })
   if (signal) call = call.abortSignal(signal)
   const { data, error } = await call
   if (error) throw error
   return data as CommunityThread
  },
  async mutate(action, payload, requestId) {
   const { data, error } = await supabase.rpc('xelay_community_mutate', { p_action: action, p_payload: payload, p_request_id: requestId, p_expected_user_id: userId })
   if (error) throw error
   return data as { id: string }
  },
 }
}
