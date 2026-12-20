/* Browser-based speed test using Cloudflare's public speed-test endpoints. */
const speedPage = document.body.dataset.page === 'speed-test';
if (speedPage) {
  const $s = id => document.getElementById(id);
  const setMetric = (id, value, unit) => { $s(id).innerHTML = value == null ? '— <small>' + unit + '</small>' : Number(value).toFixed(1) + ' <small>' + unit + '</small>'; };
  const endpoint = 'https://speed.cloudflare.com';
  const bytes = size => new Uint8Array(size);
  const timed = async fn => {
    const start = performance.now();
    await fn();
    return performance.now() - start;
  };
  async function pingTest() {
    const values = [];
    for (let i = 0; i < 5; i++) {
      const ms = await timed(async () => {
        const response = await fetch(endpoint + '/__down?bytes=0&cache=' + Math.random(), { cache: 'no-store' });
        if (!response.ok) throw new Error('Speed test server is unavailable.');
        await response.arrayBuffer();
      });
      values.push(ms);
    }
    values.sort((a,b) => a-b);
    return values[2];
  }
  async function downloadTest() {
    const sizes = [1000000, 5000000, 10000000];
    const samples = [];
    for (const size of sizes) {
      const ms = await timed(async () => {
        const response = await fetch(endpoint + '/__down?bytes=' + size + '&cache=' + Math.random(), { cache: 'no-store' });
        if (!response.ok) throw new Error('Download test failed. Please try again.');
        await response.arrayBuffer();
      });
      samples.push((size * 8 / 1000000) / (ms / 1000));
    }
    return samples[samples.length - 1];
  }
  async function uploadTest() {
    const size = 3000000;
    const payload = bytes(size);
    const ms = await timed(async () => {
      const response = await fetch(endpoint + '/__up?cache=' + Math.random(), {
        method: 'POST', body: payload, cache: 'no-store'
      });
      if (!response.ok) throw new Error('Upload test failed. Please try again.');
      await response.arrayBuffer();
    });
    return (size * 8 / 1000000) / (ms / 1000);
  }
  async function runSpeedTest() {
    const btn = $s('startSpeedTest');
    btn.disabled = true;
    btn.innerHTML = '<i data-lucide="loader-circle"></i> Testing…';
    if (window.lucide) lucide.createIcons();
    $s('speedStatus').textContent = 'Running';
    $s('speedLabel').textContent = 'Measuring ping…';
    $s('speedNote').textContent = 'Please wait and keep this page open.';
    $s('speedValue').textContent = '…';
    ['pingValue','downloadValue','uploadValue'].forEach(id => setMetric(id, null, id === 'pingValue' ? 'ms' : 'Mbps'));
    try {
      const ping = await pingTest();
      setMetric('pingValue', ping, 'ms');
      $s('speedLabel').textContent = 'Measuring download…';
      const down = await downloadTest();
      setMetric('downloadValue', down, 'Mbps');
      $s('speedValue').textContent = down.toFixed(1);
      $s('speedLabel').textContent = 'Measuring upload…';
      const up = await uploadTest();
      setMetric('uploadValue', up, 'Mbps');
      $s('speedStatus').textContent = 'Complete';
      $s('speedLabel').textContent = 'Test completed';
      $s('speedNote').textContent = 'Test finished. Run it again anytime. Results are estimates and may vary with network conditions.';
    } catch (error) {
      $s('speedStatus').textContent = 'Failed';
      $s('speedLabel').textContent = 'Could not complete test';
      $s('speedNote').textContent = error.message || 'Check your connection and try again.';
      toast($s('speedNote').textContent, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="refresh-cw"></i> Test again';
      if (window.lucide) lucide.createIcons();
    }
  }
  bootPage('speed-test.html', 'Internet Speed Test');
  $s('startSpeedTest').addEventListener('click', runSpeedTest);
}
