/* KeyBloom Cloudflare Worker entry point. GPL-2.0-or-later. */
import { handle } from './service.mjs';
export default { fetch(request, env) { return handle(request, env); } };
