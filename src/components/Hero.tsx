"use client";

import { GitBranch } from "lucide-react";
import { PillButton } from "./ui/pill-button";
import { Tag } from "./ui/tag";

export default function Hero() {
  return (
    <header className="relative overflow-hidden bg-forest-depths">
      {/* Organic blob atmosphere — layered back-to-front per the reference
          system: base canvas -> darkest blob -> mid-tone -> foreground
          highlight, each heavily blurred so only curved edges show. */}
      <div className="blob w-[560px] h-[560px] bg-abyss-green -top-40 -left-32" />
      <div className="blob w-[480px] h-[480px] bg-deep-lagoon top-10 right-0" style={{ animation: "drift 18s ease-in-out infinite" }} />
      <div className="blob w-[360px] h-[360px] bg-shadow-teal top-32 left-1/3" style={{ animation: "drift 22s ease-in-out infinite reverse" }} />

      <div className="relative z-10">
        {/* Nav */}
        <nav className="max-w-[1200px] mx-auto flex items-center justify-between px-6 py-6">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-mint-glow flex items-center justify-center flex-shrink-0">
              <GitBranch size={16} className="text-midnight-tide" />
            </div>
            <span className="font-body font-normal text-lg text-pure-light">Flux</span>
          </div>
          <div className="hidden md:flex items-center gap-6 font-body text-base font-light text-pure-light">
            <a href="#app" className="hover:text-mint-glow transition-colors">Swap</a>
            <a href="#how-it-works" className="hover:text-mint-glow transition-colors">How It Works</a>
            <a href="https://developers.circle.com/cctp/concepts/fees" target="_blank" rel="noopener noreferrer" className="hover:text-mint-glow transition-colors">CCTP Docs</a>
          </div>
          <PillButton variant="nav" size="sm" onClick={() => document.getElementById("app")?.scrollIntoView({ behavior: "smooth" })}>
            Launch App
          </PillButton>
        </nav>

        {/* Hero block */}
        <div className="max-w-[720px] mx-auto flex flex-col items-center text-center px-6 pt-16 pb-24">
          <Tag className="mb-8">Cross-Chain · CCTP-Style · Time-Aware Certificate</Tag>
          <h1 className="font-display text-pure-light text-[42px] md:text-[58px] leading-[1.05] mb-6">
            One optimizer for every path your capital can take
          </h1>
          <p className="font-body font-light text-mist-gray text-lg md:text-xl leading-relaxed max-w-[560px] mb-10">
            Splits a trade across AMM pools and CCTP-style cross-chain bridges at once, then proves
            the split is optimal — accounting for price, settlement time, gas, oracle divergence, and counterparty risk.
          </p>
          <div className="flex items-center gap-4">
            <PillButton
              onClick={() => document.getElementById("app")?.scrollIntoView({ behavior: "smooth" })}
            >
              Start Routing
            </PillButton>
            <PillButton
              variant="ghost"
              onClick={() => document.getElementById("how-it-works")?.scrollIntoView({ behavior: "smooth" })}
            >
              How It Works
            </PillButton>
          </div>
        </div>
      </div>
    </header>
  );
}
