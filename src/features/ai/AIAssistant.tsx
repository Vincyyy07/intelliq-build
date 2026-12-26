import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Cpu,
  MessageSquareText,
  Play,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useApp } from "@/context/AppContext";
import { apiRequest } from "@/services/apiClient";
import { store } from "@/services/store";
import { Spinner } from "@/components/ui";
import { errorText } from "@/utils/format";
import type { Role } from "@/types";

type AIMode = "assistant" | "agent";

interface AILink {
  label: string;
  to: string;
}

interface AgentActionProposal {
  id: string;
  action_type: string;
  title: string;
  description: string;
  params: Record<string, unknown>;
  confirm_label: string;
  danger?: boolean;
}

interface AIAssistantResponse {
  reply: string;
  provider: string;
  model: string;
  tools_used?: string[];
  links: AILink[];
  context_used: Record<string, unknown>;
}

interface AIAgentResponse {
  reply: string;
  provider: string;
  model: string;
  trace: string[];
  proposed_actions: AgentActionProposal[];
  links: AILink[];
}

interface AIAgentExecuteResponse {
  ok: boolean;
  summary: string;
  links: AILink[];
  data: Record<string, unknown>;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  mode: AIMode;
  text: string;
  provider?: string;
  model?: string;
  links?: AILink[];
  trace?: string[];
  toolsUsed?: string[];
  proposedActions?: AgentActionProposal[];
  error?: boolean;
}

const QUICK_PROMPTS: Record<AIMode, Record<Role, string[]>> = {
  assistant: {
    customer: [
      "Where is my token?",
      "How many customers are ahead of me?",
      "What is my current queue position?",
      "How long will I wait?",
      "Is my turn approaching?",
    ],
    staff: [
      "How many customers are waiting?",
      "Which customer has waited the longest?",
      "What is the current queue status?",
      "What are the peak queue hours?",
      "How can waiting time be reduced?",
    ],
    admin: [
      "How many customers visited today?",
      "What is today's queue performance?",
      "What are the busiest hours?",
      "What is the average waiting time?",
      "How accurate are the AI predictions?",
    ],
  },
  agent: {
    customer: [
      "Join fastest queue with 6 items",
      "Book fastest open slot",
      "Transfer to fastest counter",
      "Check in to my appointment",
      "Cancel my token",
    ],
    staff: [
      "Call next customer",
      "Start billing",
      "Complete checkout",
      "Pause my counter",
      "Resume my counter",
    ],
    admin: [
      "Scan bottlenecks",
      "Resolve latest alert",
      "Pause Counter 01",
      "Resume Counter 03",
    ],
  },
};

function welcomeText(mode: AIMode, role: Role): string {
  if (mode === "agent") {
    return role === "customer"
      ? "Hi! I'm **IntelliQ Agent**. Tell me what to do (e.g., *join the fastest queue*, *book a slot*, *transfer*, or *check in*). I'll inspect live data and ask you to approve before executing."
      : role === "staff"
        ? "Hi! I'm **IntelliQ Agent**. Ask me to *call next*, *start billing*, *complete checkout*, or *pause/resume your counter*."
        : "Hi! I'm **IntelliQ Agent**. Ask me to *scan bottlenecks*, *resolve the latest alert*, or *pause/resume a counter*.";
  }
  return role === "customer"
    ? "Hi! I'm **IntelliQ AI**. Ask me about your wait time, the fastest counter, appointments, priority rules, or checkout predictions for any item count."
    : role === "staff"
      ? "Hi! I'm **IntelliQ AI**. Ask about your counter status, who is next in line, or checkout time estimates."
      : "Hi! I'm **IntelliQ AI**. Ask about bottleneck alerts, staff allocation recommendations, live counter load, or ML model accuracy.";
}

function renderFormattedReply(text: string) {
  return text.split("\n").map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="ai-line-gap" />;
    const isBullet = trimmed.startsWith("- ");
    const content = isBullet ? trimmed.slice(2) : trimmed;
    const parts = content.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
    const nodes = parts.map((part, idx) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={idx}>{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return <code key={idx}>{part.slice(1, -1)}</code>;
      }
      if (part.startsWith("*") && part.endsWith("*")) {
        return <em key={idx}>{part.slice(1, -1)}</em>;
      }
      return <span key={idx}>{part}</span>;
    });
    return isBullet ? (
      <div key={i} className="ai-bullet">
        <span className="ai-bullet-dot" />
        <span>{nodes}</span>
      </div>
    ) : (
      <p key={i}>{nodes}</p>
    );
  });
}

export function AIAssistantWidget({ role }: { role: Role }) {
  const { notify } = useApp();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AIMode>("agent");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [actionStates, setActionStates] = useState<
    Record<string, "done" | "dismissed" | "error">
  >({});
  const [providerLabel, setProviderLabel] = useState("Live ML + DB");
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: "welcome-agent",
      role: "assistant",
      mode: "agent",
      text: welcomeText("agent", role),
    },
  ]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const sendLock = useRef(false);
  const execLock = useRef(false);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, open, sending, executingId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    if (open) document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const switchMode = (nextMode: AIMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    setMessages((prev) => [
      ...prev,
      {
        id: `mode-${nextMode}-${Date.now()}`,
        role: "assistant",
        mode: nextMode,
        text: welcomeText(nextMode, role),
      },
    ]);
  };

  const sendMessage = async (raw: string) => {
    const text = raw.trim();
    if (!text || sendLock.current) return;
    sendLock.current = true;
    setSending(true);
    setInput("");

    setMessages((prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        role: "user",
        mode,
        text,
      },
    ]);

    const historyPayload = messages
      .filter((m) => !m.error && m.id !== "welcome-agent")
      .slice(-10)
      .map((m) => ({
        role: m.role,
        content: m.text.slice(0, 1000),
      }));

    try {
      if (mode === "agent") {
        const res = await apiRequest<AIAgentResponse>("/api/ai/agent", {
          method: "POST",
          body: JSON.stringify({ message: text, history: historyPayload }),
        });
        setProviderLabel(
          res.provider === "gemini" ? "Gemini Agent" : "Agent • Live ML + DB",
        );
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            mode: "agent",
            text: res.reply,
            provider: res.provider,
            model: res.model,
            trace: res.trace,
            proposedActions: res.proposed_actions,
            links: res.links,
          },
        ]);
      } else {
        const res = await apiRequest<AIAssistantResponse>("/api/ai/assistant", {
          method: "POST",
          body: JSON.stringify({ message: text, history: historyPayload }),
        });
        setProviderLabel(
          res.provider === "gemini" ? "Gemini AI" : "Assistant • Live ML + DB",
        );
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            mode: "assistant",
            text: res.reply,
            provider: res.provider,
            model: res.model,
            toolsUsed: res.tools_used,
            links: res.links,
          },
        ]);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          mode,
          text: errorText(err),
          error: true,
        },
      ]);
    } finally {
      sendLock.current = false;
      setSending(false);
    }
  };

  const executeAction = async (action: AgentActionProposal) => {
    if (execLock.current || actionStates[action.id]) return;
    execLock.current = true;
    setExecutingId(action.id);
    try {
      const res = await apiRequest<AIAgentExecuteResponse>(
        "/api/ai/agent/execute",
        {
          method: "POST",
          body: JSON.stringify({
            action_type: action.action_type,
            params: action.params,
          }),
        },
      );
      setActionStates((prev) => ({ ...prev, [action.id]: "done" }));
      await store.hydrate();
      notify(action.title + " completed.");
      setMessages((prev) => [
        ...prev,
        {
          id: `exec-${Date.now()}`,
          role: "assistant",
          mode: "agent",
          text: res.summary,
          links: res.links,
        },
      ]);
    } catch (err) {
      const msg = errorText(err);
      setActionStates((prev) => ({ ...prev, [action.id]: "error" }));
      notify(msg, "error");
      setMessages((prev) => [
        ...prev,
        {
          id: `exec-err-${Date.now()}`,
          role: "assistant",
          mode: "agent",
          text: `Action failed: ${msg}`,
          error: true,
        },
      ]);
    } finally {
      execLock.current = false;
      setExecutingId(null);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`ai-fab ${open ? "open" : ""}`}
        aria-label={open ? "Close IntelliQ AI" : "Open IntelliQ AI"}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <X size={20} /> : <Sparkles size={19} />}
        <span>{open ? "Close" : "IntelliQ AI"}</span>
      </button>

      {open && (
        <aside
          className="ai-drawer"
          role="dialog"
          aria-label="IntelliQ AI Assistant and Agent"
        >
          <header className="ai-header">
            <div className="ai-title">
              <span className="ai-avatar">
                {mode === "agent" ? <Cpu size={18} /> : <Bot size={18} />}
              </span>
              <div>
                <strong>
                  {mode === "agent" ? "IntelliQ Agent" : "IntelliQ Assistant"}
                </strong>
                <small>{providerLabel}</small>
              </div>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Close AI panel"
              onClick={() => setOpen(false)}
            >
              <X size={18} />
            </button>
          </header>

          <div className="ai-mode-switch" role="tablist" aria-label="AI mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "agent"}
              className={mode === "agent" ? "active" : ""}
              onClick={() => switchMode("agent")}
            >
              <Cpu size={13} />
              Agent (Actions)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "assistant"}
              className={mode === "assistant" ? "active" : ""}
              onClick={() => switchMode("assistant")}
            >
              <MessageSquareText size={13} />
              Assistant (Q&amp;A)
            </button>
          </div>

          <div className="ai-prompts" aria-label="Quick prompts">
            {QUICK_PROMPTS[mode][role].map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={sending || executingId !== null}
                onClick={() => void sendMessage(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>

          <div className="ai-messages" ref={scrollRef}>
            {messages.map((m) => (
              <div
                key={m.id}
                className={`ai-msg ai-msg-${m.role} ${m.error ? "error" : ""}`}
              >
                <div className="ai-bubble">
                  {m.trace && m.trace.length > 0 && (
                    <div className="ai-trace" aria-label="Agent steps">
                      {m.trace.map((step, idx) => (
                        <span key={idx}>{step}</span>
                      ))}
                    </div>
                  )}
                  {m.toolsUsed && m.toolsUsed.length > 0 && (
                    <div className="ai-trace" aria-label="Tools called">
                      {m.toolsUsed.map((t, idx) => (
                        <span key={idx}>tool: {t}</span>
                      ))}
                    </div>
                  )}

                  {renderFormattedReply(m.text)}

                  {m.proposedActions && m.proposedActions.length > 0 && (
                    <div className="ai-action-list">
                      {m.proposedActions.map((act) => {
                        const stateLabel = actionStates[act.id];
                        const isRunning = executingId === act.id;
                        return (
                          <div
                            key={act.id}
                            className={`ai-action-card ${act.danger ? "danger" : ""} ${stateLabel ?? ""}`}
                          >
                            <div className="ai-action-copy">
                              <strong>{act.title}</strong>
                              <p>{act.description}</p>
                            </div>
                            <div className="ai-action-buttons">
                              {stateLabel === "done" ? (
                                <span className="ai-action-status done">
                                  <CheckCircle2 size={14} /> Executed
                                </span>
                              ) : stateLabel === "dismissed" ? (
                                <span className="ai-action-status">
                                  Dismissed
                                </span>
                              ) : stateLabel === "error" ? (
                                <span className="ai-action-status err">
                                  Failed
                                </span>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    className={`btn ${act.danger ? "danger" : "primary"} ai-act-btn`}
                                    disabled={isRunning || executingId !== null}
                                    onClick={() => void executeAction(act)}
                                  >
                                    {isRunning ? (
                                      <Spinner />
                                    ) : (
                                      <Play size={12} />
                                    )}
                                    {act.confirm_label}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn secondary ai-act-btn"
                                    disabled={isRunning}
                                    onClick={() =>
                                      setActionStates((prev) => ({
                                        ...prev,
                                        [act.id]: "dismissed",
                                      }))
                                    }
                                  >
                                    Dismiss
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {m.links && m.links.length > 0 && (
                    <div className="ai-links">
                      {m.links.map((link) => (
                        <Link
                          key={link.to}
                          to={link.to}
                          onClick={() => setOpen(false)}
                        >
                          {link.label}
                          <ArrowRight size={12} />
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {sending && (
              <div className="ai-msg ai-msg-assistant">
                <div className="ai-bubble ai-typing">
                  <Spinner />{" "}
                  {mode === "agent"
                    ? "Planning action from live queue & DB..."
                    : "Analyzing live queue & ML estimates..."}
                </div>
              </div>
            )}
          </div>

          <form
            className="ai-input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
          >
            <input
              type="text"
              placeholder={
                mode === "agent"
                  ? "Give an action (e.g., join fastest queue)..."
                  : "Ask about wait times, slots, counters..."
              }
              value={input}
              maxLength={600}
              disabled={sending || executingId !== null}
              onChange={(e) => setInput(e.target.value)}
            />
            <button
              type="submit"
              className="ai-send-btn"
              aria-label="Send message"
              disabled={sending || executingId !== null || !input.trim()}
            >
              <Send size={16} />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
