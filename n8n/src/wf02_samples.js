// Node: Sample replies (test trigger only)
// Synthetic replies: fictional people and example.com domains, one per route the workflow handles.
const base = { client_id: 'qpilot-demo', campaign: 'qpilot-p1-dec', received_at: '2026-12-08T15:20:00Z' };
const r = (o) => ({ json: { ...base, ...o } });
return [
  r({ lead_email: 'dana.reyes@northwind-health.example.com', lead_name: 'Dana Reyes', company: 'Northwind Health AI', subject: 'Re: Northwind Health AI security questionnaires',
      reply_text: 'Timing is decent, our new GRC hire starts in January. Happy to try it on a hospital questionnaire we finished in October. What do you need from us?\n\nOn Mon, Dec 7, 2026 at 9:02 AM Naman wrote:\n> Hi Dana,\n> Saw Northwind is hiring...' }),
  r({ lead_email: 'sam.ortiz@ledgerline.example.com', lead_name: 'Sam Ortiz', company: 'Ledgerline', subject: 'Re: Ledgerline security questionnaires',
      reply_text: 'Before anything else: what happens to the documents we send you?' }),
  r({ lead_email: 'li.wei@harborclaims.example.com', lead_name: 'Li Wei', company: 'Harbor Claims', subject: 'Re: Harbor Claims security questionnaires',
      reply_text: "We already use Vanta for SOC 2, so I'm not sure we need another tool." }),
  r({ lead_email: 'm.okafor@civicdispatch.example.com', lead_name: 'Maya Okafor', company: 'Civic Dispatch', subject: 'Re: Civic Dispatch security questionnaires',
      reply_text: "Legal won't let us share a completed agency questionnaire with a vendor unless there's an NDA in place first." }),
  r({ lead_email: 'tom.becker@quillrisk.example.com', lead_name: 'Tom Becker', company: 'Quill Risk', subject: 'Re: Quill Risk security questionnaires',
      reply_text: "Not me, questionnaires sit with Priya Shah, our GRC lead (priya.shah@quillrisk.example.com). Feel free to say I sent you." }),
  r({ lead_email: 'ana.silva@meridianbio.example.com', lead_name: 'Ana Silva', company: 'Meridian Bio AI', subject: 'Re: Meridian Bio AI security questionnaires',
      reply_text: 'Interesting but we are heads-down until our board meeting. Try me again mid-February.' }),
  r({ lead_email: 'k.brandt@fernway.example.com', lead_name: 'Kai Brandt', company: 'Fernway', subject: 'Re: Fernway security questionnaires',
      reply_text: 'Please remove me from your list.' }),
  r({ lead_email: 'j.park@oakline.example.com', lead_name: 'Jordan Park', company: 'Oakline', subject: 'Automatic reply: Oakline security questionnaires',
      reply_text: 'Thanks for your email. I am out of the office until January 5 with limited access to email.' }),
  r({ lead_email: 'mailer-daemon@googlemail.com', lead_name: '', company: 'Brightpath', subject: 'Delivery Status Notification (Failure)',
      reply_text: "Address not found. Your message wasn't delivered to ops@brightpath.example.com because the address couldn't be found." }),
];
