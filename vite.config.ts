import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import http from 'http';
import https from 'https';

// 移除 crossorigin 属性，兼容更多部署环境
function removeCrossorigin(): Plugin {
  return {
    name: 'remove-crossorigin',
    transformIndexHtml(html) {
      return html.replace(/ crossorigin/g, '');
    },
  };
}

// 通用远端资源代理: /remote-asset?u=<encodedUrl>
// 用于绕过第三方素材/视频/图片站点的 CORS（Agnes / TOS / imgbb 等)
function remoteAssetProxy(): Plugin {
  return {
    name: 'remote-asset-proxy',
    configureServer(server) {
      server.middlewares.use('/remote-asset', (req, res) => {
        try {
          const raw = new URL(req.url || '', 'http://x').searchParams.get('u');
          if (!raw) {
            res.statusCode = 400;
            res.end('missing u');
            return;
          }
          const target = new URL(raw);
          const client = target.protocol === 'http:' ? http : https;
          console.log('[remote-asset] ->', req.method, target.href);
          const upstream = client.request(
            {
              method: req.method,
              hostname: target.hostname,
              port: target.port || (target.protocol ==='https:' ? 443 : 80),
              path: target.pathname + target.search,
              headers: {
                // 转发必要 header，剥离 host/origin/referer 避免签名冲突
                ...(req.headers.range ? { range: req.headers.range as string } : {}),
                'user-agent': (req.headers['user-agent'] as string) || 'Mozilla/5.0',
              },
            },
            (upRes) => {
              console.log('[remote-asset] <-', upRes.statusCode, target.href);
              // 关键：加上 CORS 允许头
              res.setHeader('access-control-allow-origin', '*');
              res.setHeader('access-control-allow-methods', 'GET,HEAD,OPTIONS');
              res.setHeader('access-control-allow-headers', '*');
              // 透传 content-type / content-length / accept-ranges 等
              for (const [k, v] of Object.entries(upRes.headers)) {
                if (v === undefined) continue;
                if (/^access-control-/i.test(k)) continue;
                res.setHeader(k, v as any);
              }
              res.statusCode = upRes.statusCode || 200;
              upRes.pipe(res);
            }
          );
          upstream.on('error', (err) => {
            console.error('[remote-asset] error:', err.message, target.href);
            res.statusCode = 502;
            res.end('upstream error: ' + err.message);
          });
          upstream.end();
        } catch (e: any) {
          res.statusCode = 400;
          res.end('bad url: ' + e?.message);
        }
      });
    },
  };
}

export default defineConfig({
  base: '/Lottie-key/',
  plugins: [react(), tailwindcss(), removeCrossorigin(), remoteAssetProxy()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  server: {
    port: 3000,
    host: '0.0.0.0',
     proxy: {
      // JD GPT-Image-2 代理，解决 CORS 跨域问题
      '/jd-api': {
        target: 'http://llm-gw.jd.local',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/jd-api/, ''),
        timeout: 300000,
        proxyTimeout: 300000,
        configure: (proxy) => {
          proxy.on('error', (err, req) => {
            console.error('[vite-proxy][jd-api] error:', err.message, '->', req.url);
          });
          proxy.on('proxyReq', (_proxyReq, req) => {
            console.log('[vite-proxy][jd-api] ->', req.method, req.url);
          });
          proxy.on('proxyRes', (proxyRes, req) => {
            console.log('[vite-proxy][jd-api] <-', proxyRes.statusCode, req.url);
          });
        },
      },
      // 火山引擎 TOS（豆包生成结果视频/图片）代理，解决 <video>/fetch 跨域
      '/tos-proxy': {
        target: 'https://ark-content-generation-cn-beijing.tos-cn-beijing.volces.com',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/tos-proxy/, ''),
        timeout: 300000,
        proxyTimeout: 300000,
        configure: (proxy) => {
          proxy.on('error', (err, req) => {
            console.error('[vite-proxy][tos-proxy] error:', err.message, '->', req.url);
          });
          proxy.on('proxyReq', (_proxyReq, req) => {
            console.log('[vite-proxy][tos-proxy] ->', req.method, req.url);
          });
          proxy.on('proxyRes', (proxyRes, req) => {
            console.log('[vite-proxy][tos-proxy] <-', proxyRes.statusCode, req.url);
          });
        },
      },
      // 火山引擎 Ark（豆包 Seedream/Seedance）代理，解决 CORS 跨域
      '/ark-api': {
        target: 'https://ark.cn-beijing.volces.com',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/ark-api/, ''),
        timeout: 300000,
        proxyTimeout: 300000,
        configure: (proxy) => {
          proxy.on('error', (err, req) => {
            console.error('[vite-proxy][ark-api] error:', err.message, '->', req.url);
          });
          proxy.on('proxyReq', (_proxyReq, req) => {
            console.log('[vite-proxy][ark-api] ->', req.method, req.url);
          });
          proxy.on('proxyRes', (proxyRes, req) => {
            console.log('[vite-proxy][ark-api] <-', proxyRes.statusCode, req.url);
          });
        },
      },
    },
  },
  build: {
    modulePreload: false,
  },
});