import { ErrorBoundary } from "@/components/ErrorBoundary";
import FadeGuardDemo from "@/components/FadeGuardDemo";

export default function Home() {
  return (
    <main>
      <header className="mx-auto max-w-6xl px-6 pt-8 lg:px-10">
        <h1 className="text-2xl font-bold text-slate-100">FadeGuard — Vision Haircut Region Tracker</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">
          Milestone 2 computer-vision proof: a head-anchored hairline boundary tracked from live webcam landmarks,
          with the same ON/OFF serial signal destined for the Arduino visualized right here.
        </p>
      </header>
      <ErrorBoundary>
        <FadeGuardDemo />
      </ErrorBoundary>
    </main>
  );
}
