import { describe, expect, it } from 'vitest';
import { parseRouteLink } from '../src/engine/links';

describe('route links', () => {
  it('recognises the main planning sites', () => {
    expect(parseRouteLink('https://ridewithgps.com/routes/12345678')).toMatchObject({ site: 'Ride with GPS', id: '12345678', downloadUrl: 'https://ridewithgps.com/routes/12345678.gpx?sub_format=track' });
    expect(parseRouteLink('ridewithgps.com/routes/42?privacy_code=abc')!.downloadUrl).toContain('privacy_code=abc');
    expect(parseRouteLink('https://www.komoot.com/tour/987654321?ref=wtd')).toMatchObject({ site: 'Komoot', id: '987654321' });
    expect(parseRouteLink('https://www.komoot.de/de-de/tour/111')).toMatchObject({ site: 'Komoot', id: '111' });
    expect(parseRouteLink('https://www.strava.com/routes/3141592')).toMatchObject({ site: 'Strava', id: '3141592' });
    expect(parseRouteLink('https://connect.garmin.com/modern/course/555')).toMatchObject({ site: 'Garmin Connect', id: '555' });
    expect(parseRouteLink('https://example.org/files/ride.gpx')).toMatchObject({ site: 'GPX file' });
    expect(parseRouteLink('not a link at all')).toBeNull();
    expect(parseRouteLink('https://ridewithgps.com/users/1')).toBeNull();
  });
});

describe('loading a route from a link', () => {
  it('falls through relays and converts Komoot tours', async () => {
    const { fetchRouteText } = await import('../src/engine/links');
    const link = parseRouteLink('https://www.komoot.com/tour/77')!;
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      if (calls.length === 1) return new Response('<html>need api key</html>', { status: 403 });
      return new Response(JSON.stringify({ name: 'Loop & back', _embedded: { coordinates: { items: [{ lat: 1, lng: 2, alt: 3 }, { lat: 1.01, lng: 2, alt: 4 }] } } }));
    }) as typeof fetch;
    const gpx = await fetchRouteText(link, undefined, fake);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain(encodeURIComponent('api/v007/tours/77'));
    expect(gpx).toContain('<name>Loop &amp; back</name>');
    expect(gpx.match(/<trkpt/g)).toHaveLength(2);
  });

  it('explains when a site needs signing in', async () => {
    const { fetchRouteText } = await import('../src/engine/links');
    await expect(fetchRouteText(parseRouteLink('https://www.strava.com/routes/1')!)).rejects.toThrow(/signed-in/);
  });
});
