import { createClient } from 'npm:@supabase/supabase-js@2'

const allowedOrigins = new Set([
  'https://alphagym-com.pages.dev',
  'https://maxitradez.github.io',
])

const corsFor = (req: Request) => {
  const origin = req.headers.get('Origin') || ''
  const allowed = allowedOrigins.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  return {
    ...(allowed ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}
const json = (body: unknown, req: Request, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsFor(req), 'Content-Type': 'application/json' },
})

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsFor(req) })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, req, 405)
  try {
    const authHeader = req.headers.get('Authorization') || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
    if (!token) return json({ error: 'Sign in is required.' }, req, 401)

    const url = Deno.env.get('SUPABASE_URL')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SECRET_KEY')!
    const authClient = createClient(url, anonKey)
    const { data: authData, error: authError } = await authClient.auth.getUser(token)
    if (authError || !authData.user) return json({ error: 'Your session is invalid. Sign in again.' }, req, 401)

    const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
    const { data: actor, error: actorError } = await admin.from('profiles')
      .select('id,role,is_active').eq('id', authData.user.id).maybeSingle()
    if (actorError || !actor || actor.role !== 'owner' || !actor.is_active) {
      return json({ error: 'Only an active gym owner can manage staff.' }, req, 403)
    }

    const body = await req.json()
    if (body.action === 'list') {
      const { data, error } = await admin.from('profiles')
        .select('id,email,full_name,phone,role,is_active,created_at')
        .order('created_at', { ascending: true })
      if (error) throw error
      return json({ staff: data || [] }, req)
    }

    if (body.action === 'invite') {
      const full_name = String(body.full_name || '').trim()
      const email = String(body.email || '').trim().toLowerCase()
      const phone = body.phone ? String(body.phone).trim() : null
      const role = String(body.role || '')
      if (!full_name || full_name.length > 100 || !(email.includes('@') && email.split('@')[1]?.includes('.') && !email.includes(' ')) || email.length > 254) {
        return json({ error: 'Enter a valid name and email address.' }, req, 400)
      }
      if (!['manager','receptionist','trainer'].includes(role)) return json({ error: 'Invalid staff role.' }, req, 400)
      const { data: existing } = await admin.from('profiles').select('id').eq('email', email).maybeSingle()
      if (existing) return json({ error: 'A profile already exists for this email.' }, req, 409)

      const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
        data: { full_name },
        redirectTo: 'https://maxitradez.github.io/ALPHAGYM.COM/app.html',
      })
      if (inviteError || !invited.user) return json({ error: inviteError?.message || 'Invitation could not be sent.' }, req, 400)

      const userId = invited.user.id
      const { error: profileError } = await admin.from('profiles').upsert({
        id: userId, email, full_name, phone, role, is_active: true,
      }, { onConflict: 'id' })
      if (profileError) {
        await admin.auth.admin.deleteUser(userId)
        throw profileError
      }

      const { error: memberProfileError } = await admin.from('member_profiles').delete().eq('user_id', userId)
      if (memberProfileError) {
        await admin.auth.admin.deleteUser(userId)
        throw memberProfileError
      }
      const { error: staffProfileError } = await admin.from('staff_profiles').upsert({
        user_id: userId, job_title: role, is_active: true,
      }, { onConflict: 'user_id' })
      if (staffProfileError) {
        await admin.auth.admin.deleteUser(userId)
        throw staffProfileError
      }
      return json({ invited: true, email }, req)
    }

    if (body.action === 'update') {
      const id = String(body.id || '')
      const role = String(body.role || '')
      if (!id || !['manager','receptionist','trainer'].includes(role)) return json({ error: 'Invalid staff update.' }, req, 400)
      const { data: target, error: targetError } = await admin.from('profiles')
        .select('id,role').eq('id', id).maybeSingle()
      if (targetError || !target || target.role === 'owner') return json({ error: 'That account cannot be changed.' }, req, 404)
      const { error } = await admin.from('profiles').update({ role, updated_at: new Date().toISOString() }).eq('id', id)
      if (error) throw error
      return json({ updated: true }, req)
    }

    if (body.action === 'disable' || body.action === 'enable') {
      const id = String(body.id || '')
      if (!id || id === authData.user.id) return json({ error: 'You cannot disable your own owner account.' }, req, 400)
      const { data: target, error: targetError } = await admin.from('profiles')
        .select('id,role').eq('id', id).maybeSingle()
      if (targetError || !target || target.role === 'owner') return json({ error: 'That account cannot be changed.' }, req, 404)
      const is_active = body.action === 'enable'
      const { error } = await admin.from('profiles').update({ is_active, updated_at: new Date().toISOString() }).eq('id', id)
      if (error) throw error
      const { error: staffError } = await admin.from('staff_profiles').update({ is_active, updated_at: new Date().toISOString() }).eq('user_id', id)
      if (staffError) throw staffError
      return json({ updated: true, is_active }, req)
    }

    return json({ error: 'Unknown action.' }, req, 400)
  } catch (error) {
    console.error('staff-admin error:', error)
    return json({ error: error instanceof Error ? error.message : 'Unexpected server error.' }, req, 500)
  }
})