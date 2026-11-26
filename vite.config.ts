import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv, Plugin} from 'vite';

function suppressViteHmrWebSocket(): Plugin {
  const wsGuardSnippet = `
(function() {
  if (typeof window === 'undefined') return;
  var NativeWS = window.WebSocket;
  if (NativeWS && !NativeWS.__blindsyncPatched) {
    var PatchedWS = function(url, protocols) {
      var protoStr = String(protocols || '');
      var urlStr = String(url || '');
      if (urlStr.indexOf('supabase') === -1 && urlStr.indexOf('realtime') === -1 && (protoStr.indexOf('vite') !== -1 || urlStr.indexOf('vite') !== -1 || urlStr.indexOf('token=') !== -1)) {
        return {
          url: urlStr,
          readyState: 1,
          protocol: protoStr,
          extensions: '',
          bufferedAmount: 0,
          binaryType: 'blob',
          CONNECTING: 0,
          OPEN: 1,
          CLOSING: 2,
          CLOSED: 3,
          send: function() {},
          close: function() {},
          addEventListener: function() {},
          removeEventListener: function() {},
          dispatchEvent: function() { return true; },
          onopen: null,
          onmessage: null,
          onerror: null,
          onclose: null
        };
      }
      return protocols !== undefined ? new NativeWS(url, protocols) : new NativeWS(url);
    };
    PatchedWS.prototype = NativeWS.prototype;
    PatchedWS.CONNECTING = 0;
    PatchedWS.OPEN = 1;
    PatchedWS.CLOSING = 2;
    PatchedWS.CLOSED = 3;
    PatchedWS.__blindsyncPatched = true;
    window.WebSocket = PatchedWS;
  }
})();
`;

  return {
    name: 'suppress-vite-hmr-websocket',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('vite/dist/client/client.mjs') || id.includes('@vite/client')) {
        return wsGuardSnippet + '\n' + code;
      }
      return null;
    },
  };
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const mapsApiKey =
    env.VITE_GOOGLE_MAPS_API_KEY ||
    env.GOOGLE_MAPS_PLATFORM_KEY ||
    env.GOOGLE_MAPS_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_PLATFORM_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    '';

  const supabaseUrl =
    env.VITE_SUPABASE_URL ||
    env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    '';
  const supabaseAnonKey =
    env.VITE_SUPABASE_ANON_KEY ||
    env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    '';

  const mapboxToken =
    env.VITE_MAPBOX_ACCESS_TOKEN ||
    env.VITE_MAPBOX_API_KEY ||
    process.env.VITE_MAPBOX_ACCESS_TOKEN ||
    process.env.VITE_MAPBOX_API_KEY ||
    '';

  const defineConfigMap: Record<string, string> = {
    global: 'globalThis',
  };

  if (mapsApiKey) {
    defineConfigMap['import.meta.env.VITE_GOOGLE_MAPS_API_KEY'] = JSON.stringify(mapsApiKey);
  }
  if (mapboxToken) {
    defineConfigMap['import.meta.env.VITE_MAPBOX_ACCESS_TOKEN'] = JSON.stringify(mapboxToken);
    defineConfigMap['import.meta.env.VITE_MAPBOX_API_KEY'] = JSON.stringify(mapboxToken);
  }
  if (supabaseUrl) {
    defineConfigMap['import.meta.env.VITE_SUPABASE_URL'] = JSON.stringify(supabaseUrl);
  }
  if (supabaseAnonKey) {
    defineConfigMap['import.meta.env.VITE_SUPABASE_ANON_KEY'] = JSON.stringify(supabaseAnonKey);
  }

  return {
    plugins: [suppressViteHmrWebSocket(), react(), tailwindcss()],
    define: defineConfigMap,
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: false,
      watch: null,
    },
  };
});
