import Hero from "@/components/Hero";
import DexApp from "@/components/DexApp";

export default function Home() {
  return (
    <>
      <Hero />
      <div id="app">
        <DexApp />
      </div>
    </>
  );
}
