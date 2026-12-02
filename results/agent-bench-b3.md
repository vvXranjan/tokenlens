## Agent benchmark `b3` (smolagents ToolCallingAgent, openai/gpt-oss-20b)

### Where the input tokens went (all calls)
| Segment | Tokens | Share |
|---|---:|---:|
| system | 127,916 | 65.8% |
| tool_schema | 57,743 | 29.7% |
| history | 5,482 | 2.8% |
| tool_output | 2,124 | 1.1% |
| retry_error | 1,254 | 0.6% |

Reasoning was 80.1% of output tokens.

### Monitor vs enforce
| Tasks | Mode | Runs | Success | Stopped by TokenLens | Hit step limit | Provider rejected tool call | Mean calls | Mean tokens | Cost |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| broken_tool | monitor | 4 | 100% | 0 | 0 | 0 | 7.5 | 13,888 | $0.0053 |
| broken_tool | enforce | 4 | 25% | 2 | 0 | 0 | 4.8 | 8,808 | $0.0032 |
| normal | monitor | 8 | 62.5% | 0 | 0 | 3 | 4.5 | 7,361 | $0.0045 |
| normal | enforce | 8 | 75% | 0 | 0 | 2 | 4.1 | 7,013 | $0.0043 |

### Loop guard on the monitor runs (what enforcing would have cut)
0 of 12 runs looped until the agent's step limit. The guard caught 0 of them and missed 0. It also flagged 1 run(s) that went on to succeed (false alarms; enforcing would have killed them, cutting 7,582 tokens of useful work) and 0 run(s) that failed for other reasons. Tokens saved on runaway runs: 0 (0%), $0.0000.

### Compared with a fixed step cap (same runs)
| Step cap | Runs cut | Successful runs killed | Tokens saved |
|---:|---:|---:|---:|
| 5 | 4 | 4 | 23,205 (20.3%) |
| 8 | 2 | 2 | 4,390 (3.8%) |
| 10 | 0 | 0 | 0 (0%) |
| 15 | 0 | 0 | 0 (0%) |

1025 rate-limited (429) responses were retried by the client and are not counted as calls.
