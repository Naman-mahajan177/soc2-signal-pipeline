// Node: Sample batch (test trigger only)
// The five contacts from the case submission with the copy exactly as written there, plus two
// synthetic rows that show what gets blocked. Emails are blank because none were verified.
const initial = (first, signal) => `Hi ${first},\n\n${signal}\n\nWe draft questionnaire answers from your own approved sources: SOC 2 report, policies, past questionnaires. Each answer cites its source, questions needing an expert get flagged, and your team approves everything.\n\nTest it on one questionnaire you already finished: we draft it blind, you compare against your approved answers. No cost.\n\nWorth trying on one from last quarter?\n\nNaman`;
const c = (o) => ({ json: { client_id: 'qpilot-demo', step: 'initial', email: '', email_status: '', ...o } });
return [
  c({ first_name: 'Alex', last_name: 'Montgomery', title: 'Co-Founder & CTO', company: 'GovWorx', domain: 'govworx.ai',
      subject: "GovWorx's questionnaire analyst",
      body: "Hi Alex,\n\nSaw GovWorx is hiring an Information Security Analyst to answer security questionnaires and RFPs alongside SOC 2 and CJIS work.\n\nWe draft those answers from your approved material: SOC 2 report, CJIS policies, questionnaires you've already submitted. Each answer cites its source; anything needing your security lead gets flagged, not guessed.\n\nPilot: send one past agency questionnaire, we draft it blind, you compare. No cost.\n\nWorth setting up so your new analyst starts from a draft?\n\nNaman" }),
  c({ first_name: 'Gabor', last_name: 'Tokaji', title: 'VP Security & CloudOps', company: 'Hi Marley', domain: 'himarley.com',
      subject: 'Hi Marley security questionnaires', body: initial('Gabor', 'Saw Hi Marley is hiring a Security Trust & Compliance Analyst with security questionnaire experience.') }),
  c({ first_name: 'John', last_name: 'Willett', title: 'COO', company: 'Rogo', domain: 'rogo.ai',
      subject: 'Rogo security questionnaires', body: initial('John', 'Saw Rogo is hiring a GRC Analyst.') }),
  c({ first_name: 'Nikhil', last_name: 'Buduma', title: 'CEO', company: 'Ambience Healthcare', domain: 'ambiencehealthcare.com',
      subject: 'Ambience Healthcare security questionnaires', body: initial('Nikhil', 'Saw Ambience is hiring a Senior GRC Analyst to handle security questionnaires.') }),
  c({ first_name: 'Aabhas', last_name: 'Sharma', title: 'President & CTO', company: 'Hebbia', domain: 'hebbia.com',
      subject: 'Hebbia security questionnaires', body: initial('Aabhas', 'Saw Hebbia is hiring a Senior GRC Analyst.') }),
  // Synthetic test rows
  c({ first_name: 'Test', last_name: 'Row A', title: 'synthetic test row', company: 'Tennr', domain: 'tennr.com', email: 'test.row@tennr.com', email_status: 'VALID',
      subject: 'Tennr questionnaires', body: 'Hi Test,\n\nWe guarantee your team saves 20 hours a week. Customers like yours use us. See https://example.com\n\nNaman' }),
  c({ first_name: 'Test', last_name: 'Row B', title: 'synthetic test row', company: 'Notable', domain: 'notablehealth.com', email: 'info@notablehealth.com', email_status: 'CATCH_ALL',
      subject: 'Quick question about your security questionnaire process at Notable', body: initial('Pat', 'Notable sells to health systems, so I assume HIPAA and HITRUST questions show up in every security review.') }),
];
