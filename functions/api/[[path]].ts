import '../_lib/config-routes'
import { handleApi } from '../_lib/routes'
import type { Env } from '../_lib/auth'

export const onRequest: PagesFunction<Env> = ({ request, env, params }) =>
  handleApi(request, env, '/' + ((params.path as string[] | undefined) ?? []).join('/'))
