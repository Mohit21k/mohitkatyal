import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY')
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

const supabase = createClient(SUPABASE_URL!, SUPABASE_SERVICE_ROLE_KEY!)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const ALLOWED_CATEGORIES = [
  'Groceries',
  'Dining',
  'Bills',
  'Transport',
  'Shopping',
  'Leisure',
  'Medical',
  'Recurring Expense',
  'Misc',
]

const normalizeMerchant = (merchant: string): string =>
  merchant
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { base64Image, userId } = await req.json()

    if (!base64Image) {
      throw new Error('Missing base64Image')
    }

    const aiResponse = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `You are an expense receipt parser. Read the receipt image and return ONLY a JSON object with:
- "amount": number (grand total paid)
- "merchant": string (store or restaurant name)
- "suggestedCategory": string — MUST be exactly one of: ${ALLOWED_CATEGORIES.join(', ')}`
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Extract the expense details from this receipt.' },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Image}` } }
            ]
          }
        ],
        max_tokens: 300,
      })
    })

    const aiData = await aiResponse.json()
    if (aiData.error) throw new Error(aiData.error.message)

    const rawContent = aiData.choices[0].message.content
      .replace(/^```json\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim()
    const parsedExpense = JSON.parse(rawContent)

    let finalCategory = ALLOWED_CATEGORIES.includes(parsedExpense.suggestedCategory)
      ? parsedExpense.suggestedCategory
      : 'Misc'

    const normalized = normalizeMerchant(parsedExpense.merchant || '')
    if (normalized) {
      try {
        const { data: rules } = await supabase.from('merchant_rules').select('merchant_pattern, category')
        if (rules && rules.length > 0) {
          const exact = rules.find((r: any) => r.merchant_pattern === normalized)
          const partial = exact || rules.find(
            (r: any) => normalized.includes(r.merchant_pattern) || r.merchant_pattern.includes(normalized)
          )
          if (partial && ALLOWED_CATEGORIES.includes(partial.category)) {
            finalCategory = partial.category
          }
        }
      } catch {}
    }

    const { data, error } = await supabase
      .from('expenses')
      .insert({
        amount: Number(parsedExpense.amount),
        merchant: parsedExpense.merchant || 'Scanned Receipt',
        category: finalCategory,
        status: 'pending',
        raw_sms: 'Scanned Receipt',
        user_id: userId
      })
      .select()
      .single()

    if (error) throw error

    return new Response(JSON.stringify(data), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  } catch (error) {
    return new Response(JSON.stringify({ error: (error as Error).message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
