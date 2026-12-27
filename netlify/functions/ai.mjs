// AI mail summary endpoint (streaming SSE).
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

function sendEvent(controller, encoder, event, data) {
  controller.enqueue(encoder.encode(`event: ${event}\n`));
  controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
}

export default async (request) => {
  const encoder = new TextEncoder();
  // Read env at request time.
  const API_KEY = process.env.AI_API_KEY;
  const API_URL = process.env.AI_API_URL;
  const MODEL = process.env.AI_MODEL;
  const PASSWORD = process.env.PASSWORD;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (request.method !== "POST") {
    return json({ error: "只支持 POST 请求" }, 405);
  }

  // Access protection runs first: when PASSWORD is set, requests without the
  // correct password get 401 before any other validation or config check.
  let body = null;
  let bodyValid = true;
  try {
    body = await request.json();
  } catch {
    bodyValid = false;
  }
  const { messages, password } = body && typeof body === "object" ? body : {};

  if (PASSWORD && password !== PASSWORD) {
    return json({ error: "密码验证失败" }, 401);
  }

  if (!API_KEY) {
    return json({ error: "AI_API_KEY 未配置" }, 500);
  }

  if (!bodyValid) {
    return json({ error: "无效的 JSON" }, 400);
  }

  if (!messages) {
    return json({ error: "缺少 messages 参数" }, 400);
  }

  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(encoder.encode(": connected\n\n"));

      try {
        sendEvent(controller, encoder, "status", { message: "正在连接 AI..." });

        const response = await fetch(`${API_URL}/v1/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${API_KEY}`,
          },
          body: JSON.stringify({
            model: MODEL,
            messages: messages,
            stream: true,
          }),
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`AI 请求失败: ${response.status} - ${errorText}`);
        }

        const reader = response.body.getReader();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }

        controller.close();
      } catch (error) {
        console.error("AI API Error:", error);
        sendEvent(controller, encoder, "error", { error: error.message });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...CORS,
    },
  });
};
