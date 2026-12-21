import { RoomsView } from "./rooms/RoomsView";

// Rooms page — thin route wrapper (PLAN.md §12.10: no page-to-page
// imports; the route file owns the page component).
export function RoomsPage() {
  return <RoomsView />;
}
