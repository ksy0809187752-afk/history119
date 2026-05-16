import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import Anthropic from "@anthropic-ai/sdk";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '10mb' }));

// AI Clients Initialization
const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("GEMINI_API_KEY is missing. In deployment (e.g. Vercel), ensure this is set in Environment Variables.");
    throw new Error("GEMINI_API_KEY_MISSING");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      }
    }
  });
};

// Helper to try multiple models using the modern @google/genai SDK
async function generateWithFallback(prompt: string, imageData?: { data: string, mimeType: string }) {
  const ai = getGeminiClient();
  // Curated list of models based on AI Studio recommendations
  const models = [
    "gemini-3-flash-preview",     // Most recommended for text tasks
    "gemini-flash-latest",        // Stable flash alias
    "gemini-3.1-flash-lite",      // High availability
    "gemini-2.0-flash",           // Next-gen
    "gemini-3.1-pro-preview",     // Capable fallback
  ];
  
  let lastErr: any = null;

  for (const modelName of models) {
    try {
      console.log(`[AI] Attempting generation with model: ${modelName}`);
      
      let contents;
      if (imageData && imageData.data) {
        contents = {
          parts: [
            { text: prompt },
            { 
              inlineData: { 
                data: imageData.data, 
                mimeType: imageData.mimeType || "image/jpeg" 
              } 
            }
          ]
        };
      } else {
        contents = prompt;
      }

      const response = await ai.models.generateContent({
        model: modelName,
        contents: contents,
      });
      
      const text = response.text;
      
      if (text) {
        console.log(`[AI] Success with model: ${modelName}`);
        return text;
      }
    } catch (err: any) {
      console.error(`[AI] Model ${modelName} failed:`, err.message);
      lastErr = err;
      
      // If it's an auth error, don't brother trying next models with same key
      if (err.message.includes("403") || err.message.includes("401")) {
        break;
      }
      
      // Continue to next model if quota exceeded (429) or not found (404)
      continue;
    }
  }
  
  if (lastErr?.message?.includes("429")) {
    throw new Error("AI 무료 사용량이 모두 소진되었습니다. 1분 후 다시 시도해주시거나, 유료 티어 API 키를 사용해주세요.");
  }
  if (lastErr?.message?.includes("403") || lastErr?.message?.includes("401")) {
    throw new Error("API 키가 유효하지 않거나 권한이 없습니다. 설정 메뉴에서 API 키를 확인해주세요.");
  }
  if (lastErr?.message?.includes("404")) {
    throw new Error("사용 가능한 AI 모델을 찾을 수 없습니다. 설정 메뉴에서 사용 중인 API 키의 지원 모델을 확인해주세요.");
  }
  throw lastErr || new Error("모든 AI 모델이 응답에 실패했습니다.");
}

const getClaude = () => {
  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not defined");
  return new Anthropic({ apiKey });
};

// API Routes
app.post("/api/analyze", async (req, res) => {
  const { subject, questionText, imageData } = req.body;
  let lastError = "";
  
  try {
    const hasClaude = !!(process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY);
    const hasGemini = !!process.env.GEMINI_API_KEY;

    if (!hasClaude && !hasGemini) {
      return res.status(500).json({ error: "AI API 키가 설정되지 않았습니다. 설정메뉴에서 API 키를 입력해주세요." });
    }

    if (hasClaude) {
      try {
        const anthropic = getClaude();
        const content: any[] = [];
        
        if (imageData && imageData.data) {
          content.push({
            type: "image",
            source: {
              type: "base64",
              media_type: imageData.mimeType || "image/jpeg",
              data: imageData.data
            }
          });
        }
        
        content.push({
          type: "text",
          text: `당신은 역사 전문가이자 교육학 박사입니다. 
          과목: ${subject}
          사용자의 구체적인 질문/상황: "${questionText || "이미지의 구체적인 역사적 배경을 분석해주세요."}"
          
          [필수 요구사항 - 절대 준수]
          1. 사용자의 질문에 대해 "맞춤형"으로 매우 상세하고 전문적인 한국어 해설을 작성하세요 (최소 1200자 이상). 
          2. **중요**: 모든 사용자 질문에 똑같은 표준 리포트를 내놓지 마세요. 질문의 '핵심 키워드'와 '의도'를 정확히 파악하여 매번 새롭고 구체적인 답변을 생성해야 합니다.
          3. 단순히 사실만 나열하지 말고, 당시의 입체적인 시대상, 관련 인물들의 고뇌와 선택, 그리고 이 사건이 현대의 우리에게 주는 교훈(의의)을 깊이 있게 다루세요.
          4. 마크다운 형식을 적극 활용하여 가독성 있게 작성하세요 (## 소제목, **강조** 등).
          
          반드시 다음 JSON 형식으로만 응답하세요. 백틱 이나 "json" 단어를 포함하지 말고 순수 JSON 문자열만 출력하세요:
          {
            "subject": "${subject}",
            "title": "질문의 핵심을 찌르는 창의적이고 매력적인 제목",
            "content": "상세한 맞춤형 역사 해설 (마크다운 필수, 고도의 심층 분석)",
            "videoDescription": "이 내용을 역사 다큐멘터리로 만든다면 사용할 짧고 강렬한 한 줄 내레이션",
            "imagePrompt": "A professional-grade, cinematic historical illustration of this specific scene (English prompt)",
            "additionalInfo": "사용자가 질문한 주제와 직접적으로 연관된 신기하고 재미있는 비하인드 스토리"
          }`
        });

        const response = await anthropic.messages.create({
          model: "claude-3-5-sonnet-20240620",
          max_tokens: 4096,
          messages: [{ role: "user", content }],
          system: "You are a professional history professor. Output ONLY raw JSON. No conversational filler."
        });

        const text = (response.content[0] as any).text;
        const cleanJson = text.replace(/```json\n?|```/g, "").trim();
        return res.json(JSON.parse(cleanJson));
      } catch (err: any) {
        console.error("Claude analysis failed:", err.message);
        lastError = err.message;
      }
    }

    if (hasGemini) {
      try {
        const prompt = `당신은 역사 전문가이자 최고의 스토리텔러입니다. 
        과목: ${subject}
        사용자의 질문/상황: "${questionText || "이 사진 속에 담긴 구체적인 역사적 맥락과 배경을 분석해주세요."}"
        
        [필수 미션 - 위반 시 분석 실패]
        1. 사용자의 질문을 가장 우선순위로 두고, 그 질문에 완벽히 부합하는 "맞춤형" 심층 해설을 제공하세요 (최소 1300자 이상).
        2. **경고**: 이미 학습된 고정된 템플릿이나 보편적인 설명은 지양하고, 질문의 구체적인 세부 사항에 집중하여 답변하세요.
        3. 당시의 복잡한 정치적/사회적 상황, 인물들이 그 선택을 할 수밖에 없었던 심리적 배경, 그리고 그 사건이 이후 역사에 어떤 결정적인 물결을 일으켰는지 입체적으로 서술하세요.
        4. 마크다운(##, **, >, -)을 적극적으로 사용하여 교육용 리포트로서의 품격과 가독성을 갖추세요.
        5. 단순히 지식을 전달하는 것을 넘어, 현대의 우리에게 주는 울림과 통찰을 포함하세요.
        
        반드시 아래의 JSON 형식으로만 응답하세요 (순수 JSON 문자열만, 백틱 금지):
        {
          "subject": "${subject}",
          "title": "질문의 본질을 꿰뚫으면서도 독자의 흥미를 자극하는 매력적인 제목",
          "content": "압도적인 정보량과 통찰이 담긴 맞춤형 심층 해설 (마크다운 필수, 최소 1300자)",
          "videoDescription": "역사 다큐멘터리의 오프닝을 여는 듯한 깊이 있고 임팩트 있는 내레이션",
          "imagePrompt": "A high-end, cinematic historical reconstruction or evocative illustration of this specific topic, hyper-realistic, professional lighting (English)",
          "additionalInfo": "사용자가 질문한 내용과 직접적으로 연결되면서도 잘 알려지지 않은 신기하고 보석 같은 역사적 비하인드"
        }`;

        const text = await generateWithFallback(prompt, imageData);
        const cleanJson = text.replace(/```json\n?|```/g, "").trim();
        return res.json(JSON.parse(cleanJson));
      } catch (err: any) {
        console.error("Gemini analysis failed:", err.message);
        lastError = err.message;
      }
    }

    return res.status(500).json({ error: `AI 분석에 실패했습니다. (마지막 오류: ${lastError})` });
    
  } catch (error: any) {
    console.error("Critical failure in /api/analyze:", error);
    res.status(500).json({ error: "시스템 내부 오류가 발생했습니다: " + error.message });
  }
});

app.post("/api/quiz", async (req, res) => {
  const { content } = req.body;
  let lastError = "";
  try {
    const hasClaude = !!(process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY);
    const hasGemini = !!process.env.GEMINI_API_KEY;

    if (hasClaude) {
      try {
        const anthropic = getClaude();
        const response = await anthropic.messages.create({
          model: "claude-3-5-sonnet-20240620",
          max_tokens: 2048,
          messages: [{ role: "user", content: `다음 역사 교육 내용을 바탕으로, 학습자가 핵심 내용을 잘 이해했는지 확인할 수 있는 도전적인 OX 퀴즈 3문제를 생성하세요. 반드시 본문에 포함된 사실을 기반으로 해야 합니다.
          내용: "${content}"
          
          반드시 JSON 배열 형식으로만 응답하세요:
          [
            { "question": "질문 (한국어)", "answer": true/false, "explanation": "해설 (한국어)" }
          ]` }],
          system: "Output ONLY JSON array."
        });
        const text = (response.content[0] as any).text;
        return res.json(JSON.parse(text.replace(/```json\n?|```/g, "").trim()));
      } catch (e: any) {
        lastError = e.message;
      }
    }

    if (hasGemini) {
      try {
        const prompt = `당신은 엄격하면서도 친절한 역사 교사입니다. 아래의 역사 해설 내용을 바탕으로 학습자가 내용을 정확히 숙지했는지 확인할 수 있는 '변별력 있는' OX 퀴즈 3문제를 만드세요.
        
        내용: "${content}"
        
        요청사항: 
        1. 본문의 핵심 사실(연도, 인물, 인과관계 등)을 비틀거나 그대로 사용하여 질문을 구성하세요.
        2. 해설은 왜 정답인지, 또는 왜 오답인지 구체적인 이유를 포함하세요.
        
        반드시 다음 JSON 배열 형식으로만 응답하세요:
        [
          { "question": "질문", "answer": true/false, "explanation": "해설" }
        ]`;
        
        const text = await generateWithFallback(prompt);
        const cleanJson = text.replace(/```json\n?|```/g, "").trim();
        return res.json(JSON.parse(cleanJson));
      } catch (e: any) {
        console.error("Gemini Quiz failed:", e);
        lastError = e.message;
      }
    }
    
    return res.status(500).json({ error: `퀴즈 생성에 실패했습니다. (오류: ${lastError})` });
  } catch (e: any) {
    res.status(500).json({ error: "퀴즈 생성 시스템 오류: " + e.message });
  }
});

app.post("/api/feedback", async (req, res) => {
  const { results } = req.body;
  let lastError = "";
  try {
    if (process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY) {
      try {
        const anthropic = getClaude();
        const response = await anthropic.messages.create({
          model: "claude-3-5-sonnet-20240620",
          max_tokens: 1024,
          messages: [{ role: "user", content: `퀴즈 결과 분석 피드백 생성 (JSON: {weakness, advice}): ${JSON.stringify(results)}` }],
          system: "Output JSON object only."
        });
        const text = (response.content[0] as any).text;
        const cleanJson = text.replace(/```json\n?|```/g, "").trim();
        return res.json(JSON.parse(cleanJson));
      } catch (e: any) {
        lastError = e.message;
      }
    }

    if (process.env.GEMINI_API_KEY) {
      try {
        const prompt = `다음 역사 퀴즈 결과를 분석하여 학습자에게 따뜻하고 구체적인 피드백을 제공하세요. 
        결과 데이터: ${JSON.stringify(results)}
        
        반드시 다음 JSON 형식으로만 응답하세요:
        { "weakness": "부족한 점", "advice": "학습 조언" }`;
        
        const text = await generateWithFallback(prompt);
        const cleanJson = text.replace(/```json\n?|```/g, "").trim();
        return res.json(JSON.parse(cleanJson));
      } catch (e: any) {
        lastError = e.message;
      }
    }
    return res.status(500).json({ error: `피드백 생성에 실패했습니다. (오류: ${lastError})` });
  } catch (e: any) {
    res.status(500).json({ error: "피드백 생성 시스템 오류: " + e.message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: "spa" });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }
  app.listen(PORT, "0.0.0.0", () => console.log(`Server running on http://localhost:${PORT}`));
}

startServer();


