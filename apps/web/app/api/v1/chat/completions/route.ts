import { NextResponse, type NextRequest } from "next/server";

export async function POST(_request: NextRequest) {
  return NextResponse.json(
    {
      error: {
        message:
          "TokenLens proxy is not implemented yet. Streaming, token counting, and cost logging land in a later step.",
        type: "not_implemented",
        code: "proxy_not_implemented",
      },
    },
    { status: 501 },
  );
}
