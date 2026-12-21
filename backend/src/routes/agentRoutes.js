import { Router } from 'express';
import * as agentController from '../controllers/agentController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { agentChatSchema, approvalDecisionSchema } from '../validators/schemas.js';

const router = Router();

router.use(authenticate);
router.get('/status', authorize('owner', 'manager'), agentController.getAgentStatus);
router.get('/conversations', authorize('owner', 'manager'), agentController.listConversations);
router.get('/conversations/:id', authorize('owner', 'manager'), agentController.getConversation);
router.post(
  '/chat',
  authorize('owner', 'manager'),
  validateBody(agentChatSchema),
  agentController.chatWithAgent
);
router.get('/approvals', authorize('owner', 'manager'), agentController.listApprovals);
router.post(
  '/approvals/:id/decision',
  authorize('owner'),
  validateBody(approvalDecisionSchema),
  agentController.decideApproval
);

export default router;
