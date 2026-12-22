const { OrderModel } = require('../models/OrderModel');
async function inspectionQuery(type) {
  const orderIds = await OrderModel.find({ transformerType: type }).distinct('_id');
  const stage = type === 'CT' ? 'final_test' : 'pt_test';
  return { orderId: { $in: orderIds }, $or: [
    { currentStage: 'shipped' },
    { ['testHistory.' + stage + '.isApproved']: true },
    { ['testHistory.' + stage + '.approved']: { $in: [true, 'true'] } }
  ] };
}
module.exports = { inspectionQuery };
