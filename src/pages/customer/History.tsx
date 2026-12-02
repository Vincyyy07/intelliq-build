import { useState } from "react";
import {
  Activity,
  BookOpen,
  History,
  Monitor,
  ScanLine,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useApp } from "@/context/AppContext";
import { PageTitle, PanelHeading } from "@/components/ui";
import { isActiveToken } from "@/types";
import { HistoryTable, steps } from "./Dashboard";
import { titleCase } from "@/utils/format";
import { predictionConfig } from "@/services/predictionService";

export function HistoryPage() {
  const { state, user } = useApp(),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState("ALL");
  const rows = state.tokens
    .filter(
      (t) =>
        t.customerId === user!.id &&
        !isActiveToken(t) &&
        (status === "ALL" || t.status === status) &&
        `${t.number} ${state.counters.find((c) => c.id === t.counterId)?.name}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
  return (
    <>
      <PageTitle
        eyebrow="Customer workspace"
        title="Token history"
        description="A record of your past checkouts and their original wait estimates."
      />
      <section className="panel">
        <PanelHeading icon={History} title="Past visits" count={rows.length} />
        <div className="filter-bar">
          <label className="search-box">
            <Search size={16} />
            <input
              aria-label="Search token history"
              placeholder="Search token or counter..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select
            aria-label="Filter token status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="ALL">All statuses</option>
            {["SERVED", "MISSED", "CANCELLED"].map((s) => (
              <option key={s} value={s}>
                {titleCase(s)}
              </option>
            ))}
          </select>
        </div>
        <HistoryTable rows={rows} />
      </section>
    </>
  );
}
export function GuidePage() {
  return (
    <>
      <PageTitle
        eyebrow="Customer workspace"
        title="How IntelliQ works"
        description="A simple guide to a more predictable checkout."
      />
      <div className="two-column">
        <section className="panel">
          <PanelHeading icon={BookOpen} title="Your checkout journey" />
          <div className="panel-body">
            <ol className="steps-list guide-steps">
              {steps.map((s, i) => (
                <li key={s.title}>
                  <span>0{i + 1}</span>
                  <div>
                    <strong>{s.title}</strong>
                    <p>{s.text}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Link className="btn primary" to="/customer/scan">
              <ScanLine size={17} />
              Scan Checkout QR
            </Link>
          </div>
        </section>
        <section className="panel">
          <PanelHeading icon={Activity} title="About the demo" />
          <div className="panel-body info-list">
            <div>
              <Activity />
              <span>
                <strong>How waiting time is estimated</strong>Each checkout
                takes {predictionConfig.setupSeconds} seconds of setup,{" "}
                {predictionConfig.secondsPerItem} seconds per item, and{" "}
                {predictionConfig.handoverSeconds} seconds for handover. We add
                the remaining time of people ahead, subtracting elapsed billing
                time. This is a demo formula, not ML inference.
              </span>
            </div>
            <div>
              <Monitor />
              <span>
                <strong>Live on this browser</strong>Use separate tabs to try
                each role. Staff actions update all tabs on this browser and
                origin. This local demo does not sync across devices.
              </span>
            </div>
            <div>
              <ShieldCheck />
              <span>
                <strong>Your place is saved</strong>Refreshing does not remove
                your token. You can cancel a waiting or called token from its
                detail page. Paused counters keep your position.
              </span>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
