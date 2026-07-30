import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import * as cheerio from 'cheerio';
import axios from 'axios';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '10mb' }));

  app.post('/api/audit', async (req, res) => {
    try {
      const {
        inputType,
        url,
        pageContent,
        targetKeyword,
        secondaryKeywords,
        businessCategory,
        targetAudience,
        countryLocation,
        competitorUrl,
      } = req.body;

      let contentToAnalyze = '';

      if (inputType === 'url') {
        if (!url) {
          return res.status(400).json({ error: 'URL is required' });
        }
        try {
          const response = await axios.get(url, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
            },
            timeout: 10000,
          });
          const $ = cheerio.load(response.data);
          
          // Remove scripts, styles, etc.
          $('script, style, noscript, iframe, img, svg').remove();
          
          const title = $('title').text() || '';
          const metaDescription = $('meta[name="description"]').attr('content') || '';
          
          let h1s: string[] = [];
          $('h1').each((_, el) => { h1s.push($(el).text().trim()); });
          
          let h2s: string[] = [];
          $('h2').each((_, el) => { h2s.push($(el).text().trim()); });
          
          let h3s: string[] = [];
          $('h3').each((_, el) => { h3s.push($(el).text().trim()); });
          
          const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
          
          contentToAnalyze = `
Parsed URL: ${url}
Meta Title: ${title}
Meta Description: ${metaDescription}
H1 Tags: ${JSON.stringify(h1s)}
H2 Tags: ${JSON.stringify(h2s)}
H3 Tags: ${JSON.stringify(h3s)}
Page Content:
${bodyText.substring(0, 15000)} // Limiting length
`;
        } catch (error: any) {
          console.error("Error fetching URL:", error.message);
          return res.status(400).json({ error: `Could not fetch URL: ${error.message}` });
        }
      } else {
        if (!pageContent) {
          return res.status(400).json({ error: 'Page content is required' });
        }
        contentToAnalyze = `User Provided Content:\n${pageContent.substring(0, 15000)}`;
      }

      const prompt = `You are a Senior SEO Consultant analyzing a webpage.
Target Keyword: ${targetKeyword}
Secondary Keywords: ${secondaryKeywords || 'None provided'}
Business Category: ${businessCategory || 'Not specified'}
Target Audience: ${targetAudience || 'Not specified'}
Country/Location: ${countryLocation || 'Not specified'}
Competitor URL: ${competitorUrl || 'None provided'}

Analyze the following page content and provide a comprehensive, actionable SEO audit report following modern on-page SEO best practices. Focus only on actionable recommendations. Do not leave any section blank; if information is missing, clearly mention assumptions.

Page Content to Analyze:
"""
${contentToAnalyze}
"""
`;

      const schema = {
        type: Type.OBJECT,
        properties: {
          overallScore: {
            type: Type.INTEGER,
            description: "SEO score out of 100",
          },
          scoreCategory: {
            type: Type.STRING,
            description: "Category: 'Excellent', 'Good', 'Average', or 'Needs Improvement'",
          },
          auditSummary: {
            type: Type.STRING,
            description: "A short, professional summary of the audit findings.",
          },
          sections: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                title: { type: Type.STRING, description: "E.g., 'Meta Title Analysis', 'Heading Structure Analysis'" },
                status: { type: Type.STRING, description: "'green', 'yellow', or 'red'" },
                content: { type: Type.STRING, description: "Detailed Markdown analysis of this section." },
              },
              required: ["id", "title", "status", "content"]
            },
            description: "Detailed analysis for: Meta Title, Meta Description, Heading Structure, Keyword Optimization, Content Quality, Image SEO, Internal Linking, External Linking, URL Analysis, Local SEO.",
          },
          priorityRecommendations: {
            type: Type.OBJECT,
            properties: {
              high: { type: Type.ARRAY, items: { type: Type.STRING } },
              medium: { type: Type.ARRAY, items: { type: Type.STRING } },
              low: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ["high", "medium", "low"]
          },
          checklist: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                task: { type: Type.STRING },
                status: { type: Type.BOOLEAN, description: "true if passed, false if failed/needs work" }
              },
              required: ["task", "status"]
            },
            description: "Checklist including: Meta Title Optimized, Meta Description, H1 Present, Keyword Placement, Internal Links, Image ALT Tags, Readability, URL Structure, CTA, FAQ Section"
          },
          aiRewrite: {
            type: Type.OBJECT,
            properties: {
              seoTitle: { type: Type.STRING },
              metaDescription: { type: Type.STRING },
              introduction: { type: Type.STRING },
              optimizedParagraph: { type: Type.STRING },
            },
            required: ["seoTitle", "metaDescription", "introduction", "optimizedParagraph"]
          }
        },
        required: ["overallScore", "scoreCategory", "auditSummary", "sections", "priorityRecommendations", "checklist", "aiRewrite"]
      };

      const response = await ai.models.generateContent({
        model: 'gemini-3.6-flash',
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: schema,
          temperature: 0.2,
        },
      });

      const jsonString = response.text;
      if (!jsonString) {
          throw new Error("No response from AI");
      }
      
      const result = JSON.parse(jsonString);
      res.json(result);

    } catch (error: any) {
      console.error('Audit error:', error);
      res.status(500).json({ error: 'Failed to generate SEO audit.', details: error.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
