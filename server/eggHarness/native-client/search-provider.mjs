/** Preserve Eggist's optional SerpAPI configuration through the native web seam. */
export const inject = ['web'];

export function apply(ctx) {
  ctx.web.registerSearchProvider({
    id: 'eggist-serpapi',
    available: () => Boolean(process.env.SERPAPI_KEY),
    ready: async () => Boolean(process.env.SERPAPI_KEY),
    async search(request, signal) {
      const endpoint = new URL(process.env.SERPAPI_BASE_URL || 'https://serpapi.com/search.json');
      endpoint.searchParams.set('api_key', process.env.SERPAPI_KEY);
      endpoint.searchParams.set('engine', 'google');
      endpoint.searchParams.set('q', request.query);
      endpoint.searchParams.set('num', String(request.maxResults || 10));
      const response = await fetch(endpoint, { signal });
      if (!response.ok) throw new Error('SerpAPI 搜索失败（HTTP ' + response.status + '）');
      const data = await response.json();
      if (data.error || !Array.isArray(data.organic_results)) throw new Error('SerpAPI 未返回有效搜索结果');
      return { truncated: false, sources: data.organic_results.filter(row => /^https?:\/\//i.test(row.link)).map(row => ({
        url: row.link, title: row.title || row.link, snippet: row.snippet || ''
      })) };
    }
  });
}
