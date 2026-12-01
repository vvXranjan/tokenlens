import { AgentBenchView } from "./view";

export default function AgentBenchPage() {
  return (
    <>
      <h1>Agent bench</h1>
      <p className="sub">
        A real open-source agent (smolagents ToolCallingAgent) runs a set of support tasks through TokenLens. Two tools fail the way real
        services do. Every task runs twice: with the loop guard only watching, and with it enforcing.
      </p>
      <AgentBenchView />
    </>
  );
}
