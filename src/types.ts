export interface LayoutItem {
  id: string;
  name: string;
  status: "idle" | "deleting" | "creating" | "created" | "existing";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
}

export interface SimulationLog {
  id: string;
  text: string;
  type: "info" | "command" | "success" | "warning" | "error";
  timestamp: string;
}

export interface DebugResult {
  isValid: boolean;
  issues: Array<{
    line?: number;
    severity: "error" | "warning" | "info";
    description: string;
    suggestion: string;
  }>;
  explanation: string;
}
