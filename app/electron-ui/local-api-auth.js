'use strict';
const failure = message => Object.assign(new Error(message), { status: 403, code: 'LOCAL_REQUEST_DENIED' });
function authorizeLocalRequest(request,settings) {
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(request.socket.remoteAddress))throw failure('仅允许本机调用');
  if(![`127.0.0.1:${settings.port}`,`localhost:${settings.port}`].includes(String(request.headers.host)))throw failure('请求主机无效');
  const origin=request.headers.origin;
  if(origin && origin!=='null' && origin!=='http://127.0.0.1:5173')throw failure('不允许此网页调用本机接口');
  if(request.method==='OPTIONS')return;
}
module.exports = { authorizeLocalRequest };
