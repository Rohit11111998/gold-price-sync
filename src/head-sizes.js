for (const u of ['https://cdn.shopify.com/videos/c/o/v/02637d98ef934aa0927674f7ad302298.mp4','https://cdn.shopify.com/videos/c/o/v/3bff2360b9854158ab2aaf22000584d9.mov']) {
  const r = await fetch(u, { method: 'HEAD' }); console.log('SIZE', u, r.status, r.headers.get('content-length'), r.headers.get('content-type'));
}
