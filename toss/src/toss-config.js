/**
 * 앱인토스 콘솔에서 받은 값을 여기에 채워요.
 * - rewardedAdGroupId: 콘솔 > 인앱 광고에서 만든 "리워드 광고" 그룹 ID (비워 두면 광고 버튼이 안 보여요)
 *   토스 샌드박스(테스트 앱)에서는 자동으로 테스트 ID(ait-ad-test-rewarded-id)를 써요.
 * - skus: 콘솔 > 인앱 결제에 등록한 상품 ID (게임 안 상품 → 콘솔 SKU)
 */
export const TOSS_CONFIG = {
  version: "155",
  rewardedAdGroupId: "",
  // 콘솔 > 공유 리워드에서 만든 리워드의 moduleId (UUID). 비워 두면 친구 초대 버튼이 안 보여요
  inviteModuleId: "",
  skus: {
    revive_1: "ait.0000129409.b3a9cac3.66f43e4113.8628082150",
    revive_3: "ait.0000129409.447bd8a5.665c37d173.8628211401"
  }
};
