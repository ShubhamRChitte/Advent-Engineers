import axios from './axiosConfig';
export async function routeOrder(id: string) {
  const { data } = await axios.get('/orders/' + encodeURIComponent(id));
  const order = data.data || data;
  return { ...order, id: order._id, orderId: order.jobId, transformerName: order.transformerName || order.transformerType };
}
export async function routeTransformer(id: string) {
  const { data: unit } = await axios.get('/transformers/' + encodeURIComponent(id));
  const reference = unit.fullOrder || unit.orderId;
  const order = reference && typeof reference === 'object' && Array.isArray(reference.coreDetails)
    ? reference : reference ? await routeOrder(String(reference._id || reference)) : {};
  const used: Record<string, number> = {};
  const cores = (order.coreDetails || []).map((core: any, index: number) => {
    const type = String(core.coreType || '').toLowerCase(), sequence = used[type] || 0;
    used[type] = sequence + 1;
    const history = [unit.testHistory?.final_test, unit.testHistory?.primary_test, unit.testHistory?.secondary_test].find(history => history?.[type + '_results']?.length) || {};
    const ids = [...new Set((history[type + '_results'] || []).map((row: any) => row.internalCoreNo || row.coreId).filter(Boolean))];
    return { ...core, coreNumber: index + 1, coreType: type, coreId: ids[sequence] || unit.testHistory?.secondary_test?.[type + 'CoreId'] || '' };
  });
  return { ...order, ...unit, fullOrder: order, clientName: order.clientName, voltageRating: order.voltageRating || order.nominalSystemVoltage, cores };
}
