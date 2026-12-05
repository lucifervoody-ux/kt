import { sameSite } from './site-profile.mjs';

// Только HTML того же сайта. Проверяем каждый редирект до следующего запроса.
export async function publicHtml(request, home) {
  let url = home;
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await request.get(url, { maxRedirects: 0, timeout: 15000 });
    try {
      const headers = response.headers();
      if ([301, 302, 303, 307, 308].includes(response.status()) && headers.location) {
        url = new URL(headers.location, url).href;
        if (!sameSite(url, home)) return '';
        continue;
      }
      if (!response.ok() || !/text\/html/i.test(headers['content-type'] || '')) return '';
      return await response.text();
    } finally {
      await response.dispose();
    }
  }
  return '';
}
