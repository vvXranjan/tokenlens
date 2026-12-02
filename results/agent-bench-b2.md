## Agent benchmark `b2` (smolagents ToolCallingAgent, openai/gpt-oss-20b)

### Where the input tokens went (all calls)
| Segment | Tokens | Share |
|---|---:|---:|
| system | 131,312 | 64.8% |
| tool_schema | 59,276 | 29.2% |
| history | 8,242 | 4.1% |
| tool_output | 2,098 | 1% |
| retry_error | 1,774 | 0.9% |

Reasoning was 80.8% of output tokens.

### Monitor vs enforce
| Tasks | Mode | Runs | Success | Stopped by TokenLens | Hit step limit | Provider rejected tool call | Mean calls | Mean tokens | Cost |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| broken_tool | monitor | 4 | 75% | 0 | 0 | 1 | 7 | 12,831 | $0.0046 |
| broken_tool | enforce | 4 | 50% | 1 | 0 | 1 | 4.3 | 8,102 | $0.0031 |
| normal | monitor | 8 | 50% | 0 | 0 | 4 | 5.4 | 9,258 | $0.0057 |
| normal | enforce | 8 | 75% | 0 | 0 | 2 | 4.6 | 8,026 | $0.0050 |

### Loop guard on the monitor runs (what enforcing would have cut)
0 of 12 runs looped until the agent's step limit. The guard caught 0 of them and missed 0. It also flagged 1 run(s) that went on to succeed (false alarms; enforcing would have killed them, cutting 18,657 tokens of useful work) and 1 run(s) that failed for other reasons. Tokens saved on runaway runs: 0 (0%), $0.0000.

### Compared with a fixed step cap (same runs)
| Step cap | Runs cut | Successful runs killed | Tokens saved |
|---:|---:|---:|---:|
| 5 | 5 | 3 | 34,439 (27.5%) |
| 8 | 2 | 1 | 11,630 (9.3%) |
| 10 | 1 | 1 | 4,500 (3.6%) |
| 15 | 0 | 0 | 0 (0%) |

227 rate-limited (429) responses were retried by the client and are not counted as calls.
