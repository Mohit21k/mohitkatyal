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

  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders })
  }

  try {
    const { smsBody, userId } = await req.json()

    if (!smsBody || !smsBody.trim()) {
      throw new Error('smsBody is empty or missing')
    }

    const trimmedSms = smsBody.trim()

    // Check for duplicate raw_sms in the last 5 minutes to prevent double captures from iOS Shortcuts
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString()
    const { data: existingExpenses, error: checkError } = await supabase
      .from('expenses')
      .select('*')
      .eq('raw_sms', trimmedSms)
      .gte('created_at', fiveMinutesAgo)

    if (checkError) throw checkError

    if (existingExpenses && existingExpenses.length > 0) {
      console.log('Duplicate SMS detected within 5 minutes, skipping insertion.')
      return new Response(JSON.stringify(existingExpenses[0]), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Call OpenAI with JSON mode, all 9 categories, and OTP/promo filtering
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
            content: `You are an Indian bank SMS expense parser.
Analyze the SMS and return ONLY a JSON object with:
- "isExpense": boolean (false if the SMS is an OTP, promotional offer, balance inquiry, credit/salary deposit, or non-debit alert; true if it is an actual spend/debit/UPI/card payment)
- "amount": number (positive number, 0 if not an expense)
- "merchant": string (clean merchant or payee name)
- "suggestedCategory": string — MUST be exactly one of: ${ALLOWED_CATEGORIES.join(', ')}

Category hints:
- Pharmacy, hospital, clinic, lab, Apollo, 1mg, Practo -> Medical
- EMI, rent, loan, SIP, insurance, monthly subscription -> Recurring Expense
- Electricity, broadband, Airtel, Jio, gas, water -> Bills`
          },
          {
            role: 'user',
            content: trimmedSms
          }
        ]
      })
    })

    const aiData = await aiResponse.json()
    if (aiData.error) throw new Error(aiData.error.message)

    const rawContent = aiData.choices[0].message.content
      .replace(/^```json\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim()
    const parsedExpense = JSON.parse(rawContent)

    if (parsedExpense.isExpense === false || !parsedExpense.amount || Number(parsedExpense.amount) <= 0) {
      return new Response(
        JSON.stringify({ skipped: true, reason: 'Non-expense SMS (OTP, promo, or credit alert)' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    let finalCategory = ALLOWED_CATEGORIES.includes(parsedExpense.suggestedCategory)
      ? parsedExpense.suggestedCategory
      : 'Misc'

    // Check merchant_rules table for learned category preference (ignore if table doesn't exist yet)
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
        merchant: parsedExpense.merchant || 'Unknown Merchant',
        category: finalCategory,
        status: 'pending',
        raw_sms: trimmedSms,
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
