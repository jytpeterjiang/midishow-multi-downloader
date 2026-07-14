(async function testFetchSearchPage() {
    const testUrl = 'https://www.midishow.com/search/result?q=animenz&page=1';
    console.log('🔍 开始测试 fetch 搜索页:', testUrl);

    try {
        const resp = await fetch(testUrl, { credentials: 'include' });
        console.log('✅ HTTP 状态:', resp.status, resp.statusText);
        console.log('   Content-Type:', resp.headers.get('content-type'));

        const html = await resp.text();
        console.log('   返回内容长度:', html.length, '字符');

        // 尝试用 DOMParser 解析
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');

        const resultItems = doc.querySelectorAll('#search-result [data-key]');
        console.log('✅ 解析到结果数:', resultItems.length);

        if (resultItems.length > 0) {
            const first = resultItems[0];
            const link = first.querySelector('a')?.href;
            const title = first.querySelector('h3')?.textContent?.trim();
            console.log('   第一条:', title, '→', link);

            // 列出全部
            resultItems.forEach((el, i) => {
                const t = el.querySelector('h3')?.textContent?.trim();
                const l = el.querySelector('a')?.href;
                console.log(`   [${i + 1}] ${t} → ${l}`);
            });
        }

        // 检查分页信息
        const pageNav = doc.querySelector('nav[aria-label="分页"]');
        console.log('✅ 分页导航存在:', !!pageNav);
    } catch (err) {
        console.error('❌ fetch 失败:', err.message);
    }
})();
