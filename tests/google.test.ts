import { describe, expect, it } from 'vitest';
import { buildProfile } from '../src/engine/geo';
import { parseTrackFile } from '../src/engine/parse';
import { googleToElement, routeRects, type GooglePlace } from '../src/engine/google';
import { effectiveStops, mergeStops, placesToStops } from '../src/engine/places';

// 100 km straight north.
function line() {
  const pts: string[] = [];
  for (let km = 0; km <= 100; km += 0.25) pts.push(`<trkpt lat="${50 + km / 111.2}" lon="-115"><ele>100</ele></trkpt>`);
  return buildProfile(parseTrackFile(`<?xml version="1.0"?><gpx><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`).points);
}

const at = (km: number, off = 0.003) => ({ latitude: 50 + km / 111.2, longitude: -115 + off });
const city = (name: string) => [{ longText: name, types: ['locality', 'political'] }];

describe('Google places', () => {
  it('maps Google types to services', () => {
    const g = (types: string[]): GooglePlace => ({ id: types.join(), displayName: { text: 'X' }, location: at(1), types });
    expect(googleToElement(g(['motel', 'lodging']))?.tags).toMatchObject({ tourism: 'hotel' });
    expect(googleToElement(g(['rv_park', 'campground', 'lodging']))?.tags).toMatchObject({ tourism: 'camp_site' });
    expect(googleToElement(g(['supermarket', 'grocery_store', 'food', 'store']))?.tags).toMatchObject({ shop: 'convenience' });
    expect(googleToElement(g(['gas_station']))?.tags).toMatchObject({ shop: 'convenience' });
    expect(googleToElement(g(['chinese_restaurant', 'restaurant', 'food']))?.tags).toMatchObject({ amenity: 'restaurant' });
    expect(googleToElement(g(['coffee_shop', 'food']))?.tags).toMatchObject({ amenity: 'cafe' });
    expect(googleToElement(g(['inn', 'lodging', 'restaurant']))?.tags).toMatchObject({ tourism: 'hotel', amenity: 'restaurant' });
    expect(googleToElement(g(['park', 'tourist_attraction']))).toBeNull();
    expect(googleToElement(g(['golf_course']))).toBeNull();
  });

  it('covers the route with padded boxes', () => {
    const p = line();
    const rects = routeRects(p, 20, 45, 10, 2);
    expect(rects).toHaveLength(3);
    expect(rects[0].low.latitude).toBeCloseTo(50 + 18 / 111.2, 2);
    expect(rects[2].high.latitude).toBeCloseTo(50 + 47 / 111.2, 2);
    expect(rects[0].low.longitude).toBeLessThan(-115.02);
    expect(rects[0].high.longitude).toBeGreaterThan(-114.98);
  });

  it('names a group after the town in its addresses and says it came from Google', () => {
    const p = line();
    const els = [
      { id: 'a', displayName: { text: 'Alpen Motel' }, location: at(50), types: ['motel'], addressComponents: city('Radium') },
      { id: 'b', displayName: { text: 'Goat St Restaurant' }, location: at(50.4), types: ['restaurant'], addressComponents: city('Radium') },
      { id: 'c', displayName: { text: 'Redstreak Campground' }, location: at(80), types: ['campground'], addressComponents: city('Radium') },
    ].map((g) => googleToElement(g)!);
    const stops = effectiveStops(placesToStops(p, els), {});
    expect(stops.map((s) => s.name)).toEqual(['Radium', 'Redstreak Campground']);
    expect(stops[0].services.hotel && stops[0].services.restaurant).toBe(true);
    expect(stops[0].notes).toContain('From Google Maps');
    expect(stops[0].notes).toContain('Alpen Motel');
    expect(stops[1].services.camp).toBe(true);
  });

  it('hides hotels below the minimum stars or reviews, but keeps campsites', () => {
    const p = line();
    const hotel = (id: string, km: number, rating: number, n: number) =>
      googleToElement({ id, displayName: { text: id }, location: at(km), types: ['hotel', 'lodging'], rating, userRatingCount: n })!;
    const els = [
      hotel('Great Inn', 20, 4.6, 300),
      hotel('Few Reviews Inn', 40, 4.8, 3),
      hotel('Grim Motel', 60, 2.9, 500),
      googleToElement({ id: 'camp', displayName: { text: 'Bush Camp' }, location: at(80), types: ['campground'], rating: 2, userRatingCount: 1 })!,
    ];
    const raw = placesToStops(p, els);
    expect(effectiveStops(raw, {}).map((s) => s.name)).toEqual(['Great Inn', 'Few Reviews Inn', 'Grim Motel', 'Bush Camp']);
    expect(effectiveStops(raw, { minStars: 4 }).map((s) => s.name)).toEqual(['Great Inn', 'Few Reviews Inn', 'Bush Camp']);
    const strict = effectiveStops(raw, { minStars: 4, minReviews: 50 });
    expect(strict.map((s) => s.name)).toEqual(['Great Inn', 'Bush Camp']);
    expect(strict[0].notes).toContain('4.6★, 300 reviews');

    // Merging keeps every stay, so loosening the filter brings hidden ones back.
    const merged = mergeStops(p, [], raw).stops;
    expect(effectiveStops(merged, {}).length).toBe(4);
  });

  it('keeps a stop with food when its only hotel is filtered out', () => {
    const p = line();
    const els = [
      googleToElement({ id: 'h', displayName: { text: 'Bad Hotel' }, location: at(30), types: ['hotel'], rating: 3, userRatingCount: 40, addressComponents: city('Smallton') })!,
      googleToElement({ id: 'r', displayName: { text: 'Diner' }, location: at(30.3), types: ['restaurant'], addressComponents: city('Smallton') })!,
    ];
    const s = effectiveStops(placesToStops(p, els), { minStars: 4 });
    expect(s).toHaveLength(1);
    expect(s[0].name).toBe('Smallton');
    expect(s[0].services.hotel).toBe(false);
    expect(s[0].services.restaurant).toBe(true);
    expect(s[0].notes).toContain('1 lower-rated hidden');
  });
});
