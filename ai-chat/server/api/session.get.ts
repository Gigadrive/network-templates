import { getAllowance } from '../utils/allowance';
import { currentUser } from '../utils/auth';
import { availableModels, chatPassword } from '../utils/config';
import { gateway } from '../utils/gateway';

export default defineEventHandler(async (event) => {
  const user = await currentUser(event);
  const { models, defaultModel } = availableModels();
  return {
    user: user ? { name: user.name } : null,
    allowance: user ? await getAllowance(user.id) : null,
    models,
    defaultModel,
    gatewayReady: gateway() !== undefined,
    signUpOpen: chatPassword() !== undefined,
  };
});
