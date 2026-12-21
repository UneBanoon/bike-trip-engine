import { describe, expect, it } from 'vitest';
import { parseRouteLink } from '../src/engine/links';

describe('route links', () => {
  it('recognises the main planning sites', () => {
    expect(parseRouteLink('https://ridewithgps.com/routes/12345678')).toMatchObject({ site: 'Ride with GPS', id: '12345678', apiUrl: 'https://ridewithgps.com/routes/12345678.json' });
    expect(parseRouteLink('ridewithgps.com/routes/42?privacy_code=abc')!.apiUrl).toContain('privacy_code=abc');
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
  it('reads Komoot tours directly', async () => {
    const { fetchRouteText } = await import('../src/engine/links');
    const link = parseRouteLink('https://www.komoot.com/tour/77')!;
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ name: 'Loop & back', _embedded: { coordinates: { items: [{ lat: 1, lng: 2, alt: 3 }, { lat: 1.01, lng: 2, alt: 4 }] } } }));
    }) as typeof fetch;
    const gpx = await fetchRouteText(link, undefined, fake);
    expect(calls).toEqual(['https://www.komoot.com/api/v007/tours/77?_embedded=coordinates']);
    expect(gpx).toContain('<name>Loop &amp; back</name>');
    expect(gpx.match(/<trkpt/g)).toHaveLength(2);
  });

  it('explains when a site needs signing in', async () => {
    const { fetchRouteText } = await import('../src/engine/links');
    await expect(fetchRouteText(parseRouteLink('https://www.strava.com/routes/1')!)).rejects.toThrow(/signed-in/);
  });
});

describe('Ride with GPS JSON', () => {
  it('converts track points and points of interest', async () => {
    const { rwgpsToGpx } = await import('../src/engine/links');
    const gpx = rwgpsToGpx({
      name: 'Test <route>',
      track_points: [{ x: -74, y: 4.7, e: 2600 }, { x: -74.01, y: 4.71, e: 2610 }],
      points_of_interest: [{ lat: 4.705, lng: -74.005, name: 'Gambita', description: 'Small town with food and accommodation' }],
    });
    expect(gpx).toContain('<name>Test &lt;route&gt;</name>');
    expect(gpx.match(/<trkpt/g)).toHaveLength(2);
    expect(gpx).toContain('<wpt lat="4.705" lon="-74.005"><name>Gambita</name><desc>Small town');
    expect(() => rwgpsToGpx({ track_points: [] })).toThrow(/public/);
  });
});
