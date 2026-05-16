export interface HistoryExplantion {
  subject: string;
  title: string;
  content: string;
  videoDescription: string;
  imagePrompt: string;
  additionalInfo: string;
  isDemo?: boolean;
}

export interface QuizItem {
  question: string;
  answer: boolean;
  explanation: string;
}

export interface QuizResult {
  score: number;
  total: number;
  wrongAnswers: Array<{
    question: string;
    explanation: string;
  }>;
  feedback: {
    weakness: string;
    advice: string;
  };
}

export const analyzeHistoryQuestion = async (
  subject: string,
  questionText?: string,
  imageData?: { data: string; mimeType: string }
 ): Promise<HistoryExplantion> => {
  const response = await fetch("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subject, questionText, imageData })
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || "역사 분석에 실패했습니다. API 설정을 확인해주세요.");
  }

  return await response.json();
};

export const generateOXQuiz = async (explanation: HistoryExplantion): Promise<QuizItem[]> => {
  const response = await fetch("/api/quiz", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: explanation.content })
  });

  if (!response.ok) {
    throw new Error("학습 퀴즈를 생성하지 못했습니다.");
  }

  return await response.json();
};

export const generateFeedback = async (
  subject: string,
  quizItems: QuizItem[],
  userResponses: boolean[]
): Promise<QuizResult> => {
  const results = quizItems.map((item, index) => ({
    question: item.question,
    isCorrect: item.answer === userResponses[index],
    explanation: item.explanation
  }));

  const score = results.filter(r => r.isCorrect).length;

  try {
    const response = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject, results })
    });

    if (!response.ok) {
      throw new Error("Feedback failed");
    }

    const feedback = await response.json();

    return {
      score,
      total: quizItems.length,
      wrongAnswers: results.filter(r => !r.isCorrect).map(r => ({
        question: r.question,
        explanation: r.explanation
      })),
      feedback: feedback.weakness ? feedback : { weakness: "복습이 필요합니다.", advice: "다시 한 번 학습해보세요!" }
    };
  } catch (error) {
    return {
      score,
      total: quizItems.length,
      wrongAnswers: results.filter(r => !r.isCorrect).map(r => ({
        question: r.question,
        explanation: r.explanation
      })),
      feedback: {
        weakness: "학습 내용의 세부 사항을 다시 확인해보세요.",
        advice: "핵심 사건을 중심으로 복습하면 큰 도움이 될 것입니다!"
      }
    };
  }
};

export const generateHistoricalImage = async (prompt: string): Promise<string> => {
  const keywords = encodeURIComponent(prompt.split(',')[0] || "history");
  return `https://images.unsplash.com/photo-1461360228754-6e81c478585b?auto=format&fit=crop&q=80&w=1200&history=${keywords}`;
};


