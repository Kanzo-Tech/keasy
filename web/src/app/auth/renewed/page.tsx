import { Renewed } from "./renewed";

/**
 * Where the tab that signed in again lands (`SIGN_IN_AGAIN`, `session.ts`). Outside `(main)`, so it
 * draws no shell; behind the edge like every path, so reaching it means the session is back.
 */
export default function RenewedPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Renewed />
    </main>
  );
}
