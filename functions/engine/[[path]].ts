import { handleEngine } from '../_lib/engine'
import type { Env } from '../_lib/auth'

export const onRequest: PagesFunction<Env> = ({ request, env, params }) =>
  handleEngine(request, env, '/' + ((params.path as string[] | undefined) ?? []).join('/'))
