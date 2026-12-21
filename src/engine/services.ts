import { allServices, noServices, type Services } from './types';

/**
 * Read services from the naming conventions used in the trip spreadsheets:
 * "[s]" or "[AS]" means all services, "[NS]" means none, and words in the
 * name or description (water, grocery, hotel, camp...) switch single services on.
 */
export function guessServices(name: string, desc = ''): Services {
  const text = `${name} ${desc}`.toLowerCase();
  if (/\[ns\]|no services/.test(text)) return noServices();
  const s = /\[s\]|\[as\]|all services|with services|services/.test(text) ? allServices() : noServices();
  if (/water|spring|creek|river|lake|tap|fountain/.test(text)) s.water = true;
  if (/grocery|groceries|store|market|shop|supermarket|tienda|resupply|gas station/.test(text)) s.grocery = true;
  if (/restaurant|resta?u?rant|food|diner|pub|bar\b|pizza|cafe|café/.test(text)) s.restaurant = true;
  if (/coffee|cafe|café|espresso/.test(text)) s.coffee = true;
  if (/hotel|motel|lodge|inn\b|hostel|resort|guest ?house|b&b|hacienda|cabin|hostal/.test(text)) s.hotel = true;
  if (/camp|\bcg\b|\bpra\b|rec(reation)? site|campground|campsite|rv park|bivy/.test(text)) {
    s.camp = true;
    s.water ||= /\bcg\b|campground/.test(text);
  }
  return s;
}

/** Strip the spreadsheet tags from a display name. */
export function cleanName(name: string): string {
  return name.replace(/\[(s|as|ns)\]/gi, '').replace(/\s+/g, ' ').trim();
}
