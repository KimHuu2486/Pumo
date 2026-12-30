/** Purpose: Relay Telegram Login tgAuthResult payloads from the return_to page back to the active Pumo window under strict CSP. */
(
  /** Parses Telegram tgAuthResult from hash or query and hands it off via postMessage, BroadcastChannel and localStorage. @returns No value. */
  function completeTelegramCallback() {
    var params = new URLSearchParams(window.location.search);
    var flow = params.get('flow');

    var storageKey = 'pumo:telegram-oauth-result:' + flow;
    var pendingKey = 'pumo:telegram-oauth-pending';
    var channelName = 'pumo-telegram-oauth:' + flow;
    var pattern = /[#?&]tgAuthResult=([A-Za-z0-9\-_=]+)/;
    var hashMatch = String(window.location.hash || '').match(pattern);
    var searchMatch = String(window.location.search || '').match(pattern);
    var rawToken =
      (hashMatch && hashMatch[1]) || (searchMatch && searchMatch[1]) || '';

    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      // Ignore history scrub error.
    }

    /** Show an explicit recovery path when the browser loses the original tab. @returns Nothing. */
    function showSessionError() {
      var title = document.getElementById('title');
      var message = document.getElementById('message');
      if (title) title.textContent = 'Chưa thể xác thực Telegram';
      if (message)
        message.textContent =
          'Hãy quay lại Pumo và thử lại trong cùng trình duyệt. Nếu bạn mở Pumo từ màn hình chính, hãy thử mở bằng Safari.';
    }

    if (!flow || !/^[a-f0-9-]{36}$/.test(flow)) {
      showSessionError();
      return;
    }

    var pending = null;
    try {
      var saved = JSON.parse(
        window.sessionStorage.getItem(pendingKey) || 'null',
      );
      if (
        saved &&
        saved.flow === flow &&
        Number.isFinite(saved.ts) &&
        saved.ts <= Date.now() &&
        Date.now() - saved.ts <= 300000
      )
        pending = saved;
    } catch {
      // The original desktop window may still receive the handoff.
    }
    var fallbackRoute =
      pending && pending.mode === 'link' ? '#/account' : '#/login';

    var basePath = window.location.pathname.replace(
      /\/telegram-callback(?:\.html)?\/?$/i,
      '/',
    );
    var targetUrl = new URL(
      basePath + fallbackRoute,
      window.location.origin,
    ).toString();

    /** Decodes a Base64URL-encoded UTF-8 JSON Telegram auth payload. @param encoded Base64URL string. @returns Parsed object or null. */
    function decodeResult(encoded) {
      if (!encoded) return null;
      try {
        var base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
        var pad = base64.length % 4;
        if (pad > 1) {
          base64 += new Array(5 - pad).join('=');
        }
        var binary = window.atob(base64);
        var text = binary;
        if (typeof window.TextDecoder !== 'undefined') {
          var bytes = new Uint8Array(binary.length);
          for (var i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          text = new window.TextDecoder('utf-8').decode(bytes);
        }
        var parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object') return null;
        var id = Number(parsed.id);
        var authDate = Number(parsed.auth_date);
        if (
          !Number.isSafeInteger(id) ||
          id <= 0 ||
          !Number.isSafeInteger(authDate) ||
          authDate <= 0 ||
          typeof parsed.hash !== 'string' ||
          !parsed.hash.trim()
        ) {
          return null;
        }
        return parsed;
      } catch {
        return null;
      }
    }

    var parsedResult = decodeResult(rawToken);
    if (!parsedResult) {
      showSessionError();
      return;
    }

    var payload = {
      type: 'pumo-telegram-oauth',
      flow: flow,
      result: parsedResult,
      ts: Date.now(),
    };

    if (params.get('handoff') === 'redirect') {
      if (!pending) {
        showSessionError();
        return;
      }
      try {
        window.sessionStorage.setItem(storageKey, JSON.stringify(payload));
        window.location.replace(targetUrl);
      } catch {
        showSessionError();
      }
      return;
    }

    var closeButton = document.getElementById('close-btn');
    if (closeButton) {
      closeButton.addEventListener(
        'click',
        /** Closes the popup window when clicked by the user. @returns No value. */
        function onCloseClick() {
          window.close();
        },
      );
    }

    var delivered = false;
    var channel = null;

    /** Closes the active BroadcastChannel safely if open. @returns No value. */
    function closeChannel() {
      if (!channel) return;
      try {
        channel.onmessage = null;
        channel.close();
      } catch {
        // Ignore BroadcastChannel close error.
      }
      channel = null;
    }

    /** Updates the popup UI and attempts to close the popup once the main Pumo window receives the result. @returns No value. */
    function markDeliveredToMainWindow() {
      if (delivered) return;
      delivered = true;
      closeChannel();
      try {
        window.close();
      } catch {
        // Ignore popup close restriction.
      }
      var titleEl = document.getElementById('title');
      var messageEl = document.getElementById('message');
      if (titleEl) {
        titleEl.textContent = 'Đã gửi xác nhận về Pumo';
      }
      if (messageEl) {
        messageEl.textContent =
          'Xác thực Telegram đang được hoàn tất trên cửa sổ Pumo chính. Bạn có thể đóng cửa sổ này.';
      }
      if (closeButton) {
        closeButton.hidden = false;
      }
    }

    var stored = false;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(payload));
      stored = true;
    } catch {
      // Ignore storage quota or private-mode restriction.
    }

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(channelName);
        channel.onmessage =
          /** Listens for handoff acknowledgement from the main Pumo window. @param event Broadcast message event. @returns No value. */
          function onChannelMessage(event) {
            if (
              event &&
              event.data &&
              event.data.type === 'pumo-telegram-oauth-ack'
            ) {
              markDeliveredToMainWindow();
            }
          };
        channel.postMessage(payload);
      }
    } catch {
      // Ignore BroadcastChannel error.
    }

    var notifiedOpener = false;
    if (window.opener && !window.opener.closed) {
      try {
        window.opener.postMessage(payload, window.location.origin);
        notifiedOpener = true;
      } catch {
        // Ignore cross-origin postMessage restriction.
      }
    }

    if (notifiedOpener) {
      markDeliveredToMainWindow();
      return;
    }

    window.setTimeout(
      /** Checks whether an open Pumo tab consumed the callback; falls back to same-tab navigation on mobile or isolated tabs. @returns No value. */
      function checkDeliveryOrFallback() {
        if (delivered) return;
        var consumedByMainTab;
        try {
          consumedByMainTab =
            stored && window.localStorage.getItem(storageKey) === null;
        } catch {
          consumedByMainTab = false;
        }
        closeChannel();
        if (consumedByMainTab) {
          markDeliveredToMainWindow();
          return;
        }
        if (!pending || !stored) {
          if (stored) {
            try {
              window.localStorage.removeItem(storageKey);
            } catch {
              /* Storage unavailable. */
            }
          }
          showSessionError();
          return;
        }
        window.location.replace(targetUrl);
      },
      650,
    );
  }
)();
