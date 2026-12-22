'use strict';
/** Ana süreçle konuşma. Başarısız işlem { code, message, status } taşıyan bir hata fırlatır. */
const lu = {
  ...luBridge,
  async call(method, ...args) {
    const r = await luBridge.invoke(method, args);
    if (r.error) throw Object.assign(new Error(r.error.message || r.error.code), r.error);
    return r.value;
  },
};
