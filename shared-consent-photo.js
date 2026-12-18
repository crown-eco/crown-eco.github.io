(function(root) {
'use strict';
function compress(file) {
  return new Promise(function(resolve,reject) {
    if (!file || !/^image\//.test(file.type || '') || file.size > 25 * 1024 * 1024) return reject(new Error('image'));
    var reader = new FileReader();
    reader.onerror = function() { reject(new Error('read')); };
    reader.onload = function(event) {
      var img = new Image();
      img.onerror = function() { reject(new Error('decode')); };
      img.onload = function() {
        try {
          if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > 120000000) throw new Error('size');
          var scale = Math.min(1,1600 / Math.max(img.naturalWidth,img.naturalHeight));
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1,Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1,Math.round(img.naturalHeight * scale));
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
          ctx.drawImage(img,0,0,canvas.width,canvas.height);
          for (var quality = 0.8; quality >= 0.4; quality -= 0.1) {
            var url = canvas.toDataURL('image/jpeg',quality);
            var data = url.slice('data:image/jpeg;base64,'.length);
            if (/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(url) && data.length % 4 === 0 && data.length * 3 / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0) <= 2 * 1024 * 1024) {
              resolve({mime:'image/jpeg',data:data}); return;
            }
          }
          throw new Error('large');
        } catch (_) { reject(new Error('image')); }
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
  });
}

async function select(state, input, ui, compressor) {
  var file = input.files && input.files[0];
  if (!file || (ui.locked && ui.locked())) return;
  var selection = ++state.selection;
  state.busy = true; ui.ready(false);
  ui.status('写真を準備しています…');
  try {
    var photo = await (compressor || compress)(file);
    if (selection !== state.selection) return;
    state.photo = photo;
    ui.preview.src = 'data:' + photo.mime + ';base64,' + photo.data;
    ui.preview.style.display = 'block';
    ui.retake.style.display = '';
    ui.status('文字と署名が読めることをご確認ください。');
    if (ui.stage) await ui.stage(photo, selection);
  } catch (_) {
    if (selection !== state.selection) return;
    ui.status(state.photo ? 'この写真は読み込めませんでした。前の写真は残っています。写真を選び直してください。' : 'この写真は読み込めませんでした。JPEGなど別の写真を選ぶか、撮り直してください。');
  } finally {
    if (selection === state.selection) {
      state.busy = false; ui.ready(!!state.photo); input.value = '';
    }
  }
}
var retryDelays = new WeakMap();
function retryable(response, body) {
  return response.status === 503 && (body?.error_code === 'authorization_unavailable' || body?.error_code === 'photo_busy');
}
async function stage(url, token, photo, current) {
  var start = root.performance.now(), result = 'failure', quota = false, busy = false;
  try {
    for (var attempt = 0; attempt < 3 && current(); attempt++) {
      var response = await root.fetch(url, {
        method:'POST', credentials:'omit', redirect:'error', signal:AbortSignal.timeout(10000),
        headers:{'Content-Type':'application/json','X-Ecopita-Session':token,'X-Ecopita-Photo-Attempt':String(attempt+1)},
        body:JSON.stringify({mime:photo.mime,data:photo.data})
      });
      if (response.status === 401) { result = 'fallback_401'; return {}; }
      var body = null;
      try { body = await response.json(); } catch (_) {}
      if (!current()) return {};
      if (response.ok && body?.ok === true &&
          typeof body.photo_id === 'string' && body.photo_id &&
          typeof body.photo_nonce === 'string' && body.photo_nonce) {
        result = 'success';
        return {photo_id:body.photo_id,photo_nonce:body.photo_nonce};
      }
      quota = quota || response.status === 429;
      busy = busy || (response.status === 503 && body?.error_code === 'photo_busy');
      var wait = body?.retry_after_ms;
      if ((response.status === 429 || response.status === 503) && attempt < 2 &&
          Number.isSafeInteger(wait) && wait >= 0 && wait <= 2147483647) {
        await new Promise(function(resolve) { root.setTimeout(resolve, wait); });
        continue;
      }
      if (response.status === 503) {
        result = 'fallback_503';
        if (attempt === 2 && retryable(response, body)) {
          retryDelays.set(photo, wait);
          return {retry:true};
        }
        return {};
      }
      if (response.status === 429) result = 'quota';
      return {message: response.status === 403 ? '送信できませんでした。管理者に連絡してください' : '写真を送り直してください'};
    }
    return {};
  } catch (_) {
    return {message:'写真を送り直してください'};
  } finally {
    try { root.performance.measure('consent_photo_stage', {start:start,end:root.performance.now(),detail:{result:result,quota:quota,busy:busy}}); } catch (_) {}
  }
}
function pause(ms, signal) {
  return new Promise(function(resolve) {
    var id = root.setTimeout(finish, ms);
    function finish() {
      root.clearTimeout(id);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, {once:true});
  });
}
async function stageInBackground(url, token, photo, current, onDone, signal) {
  var start = root.performance.now(), result = 'stopped', wait = retryDelays.get(photo);
  retryDelays.delete(photo);
  function active() { return !signal.aborted && current(); }
  try {
    for (var attempt = 4; attempt <= 18 && active(); attempt++) {
      var delay = Math.max(attempt <= 9 ? 10000 : 20000, Number.isSafeInteger(wait) ? wait : 0);
      var remaining = 240000 - (root.performance.now() - start);
      if (remaining <= 0) { result = 'gave_up'; return; }
      await pause(Math.min(remaining, delay), signal);
      if (!active()) return;
      if (delay > remaining || root.performance.now() - start > 240000) { result = 'gave_up'; return; }
      var timeout = AbortSignal.timeout(10000);
      var response = await root.fetch(url, {
        method:'POST', credentials:'omit', redirect:'error',
        signal:AbortSignal.any ? AbortSignal.any([signal,timeout]) : timeout,
        headers:{'Content-Type':'application/json','X-Ecopita-Session':token,'X-Ecopita-Photo-Attempt':String(attempt)},
        body:JSON.stringify({mime:photo.mime,data:photo.data})
      });
      if (!active() || response.status === 401 || response.status === 403) return;
      var body = await response.json();
      if (!active()) return;
      if (response.ok && body?.ok === true && typeof body.photo_id === 'string' && body.photo_id &&
          typeof body.photo_nonce === 'string' && body.photo_nonce) {
        onDone({photo_id:body.photo_id,photo_nonce:body.photo_nonce});
        result = 'success_after_retry';
        return;
      }
      if (!retryable(response, body)) return;
      wait = body.retry_after_ms;
    }
    if (active()) result = 'gave_up';
  } catch (_) {
    // Only explicit transient 503 responses permit another upload.
  } finally {
    try { root.performance.measure('consent_photo_stage', {start:start,end:root.performance.now(),detail:{background:true,result:result}}); } catch (_) {}
  }
}
root.ECOPITA_CONSENT_PHOTO = { compress:compress, select:select, stage:stage, stageInBackground:stageInBackground };
})(window);
