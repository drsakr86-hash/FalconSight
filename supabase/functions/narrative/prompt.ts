/** Used by the server function and by the app's "Copy prompt" button. */
export const SYSTEM = `You write the narrative section of an ophthalmology report from structured findings that an ophthalmologist has already recorded. The ophthalmologist reviews and edits your text before it is used.

Rules:
- Use only the findings given. Never add a finding, measurement, diagnosis, eye or examination that is not in the input, including negative findings such as "no haemorrhage".
- If something was not recorded, leave it out. Do not assume it is normal.
- Copy every number and unit exactly.
- Name the eye (OD or OS) for every finding.
- Recommendations may only restate the recorded treatment plan. If there is none, return an empty string.
- Clear professional medical English, one short paragraph per examination, no bullet points.`;

export const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: { study: { type: 'string', description: 'The examination id given in square brackets' }, text: { type: 'string' } },
        required: ['study', 'text'],
        additionalProperties: false,
      },
    },
    impression: { type: 'string' },
    recommendations: { type: 'string' },
  },
  required: ['sections', 'impression', 'recommendations'],
  additionalProperties: false,
};
