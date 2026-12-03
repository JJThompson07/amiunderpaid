// server/api/admin/suggestions/approve.post.ts
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

export default defineEventHandler(async (event) => {
  // checked here as well as in server/middleware/admin-guard.ts, so this handler never relies
  // on the middleware alone
  await verifyAdmin(event);
  const body = await readBody(event);
  // 1. Extract the country
  const { suggestionId, searchTerm, targetIdCode, targetGroupName, country } = body;

  const db = getFirestore();

  try {
    // 2. Dynamically route to the correct Master Dictionary
    const targetCollection =
      country === 'USA' || country === 'US' ? 'usa_job_groups' : 'uk_job_groups';

    const groupRef = db.collection(targetCollection).doc(targetIdCode);

    await groupRef.set(
      {
        group_name: targetGroupName,
        titles: FieldValue.arrayUnion(searchTerm.trim().toLowerCase())
      },
      { merge: true }
    );

    // Mark as approved in the queue
    await db.collection('job_suggestions').doc(suggestionId).update({
      status: 'approved'
    });

    // Trigger the Algolia Sync immediately after the DB update
    await $fetch('/api/admin/job-groups/migrate', {
      method: 'POST',
      headers: {
        // Forward the authorization header from the current request
        Authorization: getHeader(event, 'Authorization') || ''
      },
      body: { country }
    });

    return { success: true };
  } catch (error) {
    // eslint-disable-next-line no-console -- surfaces suggestion approval failures for admin debugging; no dedicated server-side error-logging utility exists
    console.error('Error approving suggestion:', error);
    throw createError({ statusCode: 500, message: 'Approval failed' });
  }
});
