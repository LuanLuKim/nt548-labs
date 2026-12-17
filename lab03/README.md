# NT548 — Lab 03: Microservices và giám sát trên Kubernetes

## Tổng quan

Triển khai ba dịch vụ trên kind, theo dõi tài nguyên Kubernetes và số liệu HTTP, thử gửi cảnh báo qua Slack/Gmail, và truy cập các công cụ giám sát qua HTTPS.

```text
Trình duyệt → port-forward → Frontend ─┬→ Catalog (/products)
                                      └→ Orders (/orders)

Prometheus ── scrape qua ServiceMonitor ──→ Catalog (/metrics)
Grafana ── truy vấn ──→ Prometheus
Prometheus ── gửi cảnh báo ──→ Alertmanager ──→ Slack / Gmail

Trình duyệt ── HTTPS ──→ Cilium Ingress ──→ Grafana / Prometheus / Alertmanager
```

## Cấu trúc mã nguồn

| File / thư mục | Vai trò |
|---|---|
| [`frontend.js`](frontend.js), [`catalog.js`](catalog.js), [`orders.js`](orders.js), [`Dockerfile`](Dockerfile) | Mã ứng dụng và image dùng chung cho ba Deployment. |
| [`frontend.yaml`](frontend.yaml), [`catalog.yaml`](catalog.yaml), [`orders.yaml`](orders.yaml) | Deployment và Service trong namespace `lab03`. |
| [`kind-config.yaml`](kind-config.yaml), [`cilium-values.yaml`](cilium-values.yaml) | Cấu hình cluster kind và Cilium. |
| [`values.yaml`](values.yaml), [`service-monitor.yaml`](service-monitor.yaml), [`prometheus-rules.yaml`](prometheus-rules.yaml) | Cấu hình bộ giám sát, thu thập metrics và đánh giá cảnh báo. |
| [`dashboards/`](dashboards/) | Hai dashboard Grafana (Kubernetes và Catalog) và cấu hình Kustomize để nạp qua ConfigMap. |
| [`monitoring-ingress.yaml`](monitoring-ingress.yaml) | Ingress và chứng chỉ self-signed cho ba giao diện giám sát. |
| [`alertmanager-config.example.yaml`](alertmanager-config.example.yaml), [`alertmanager-secret.example.yaml`](alertmanager-secret.example.yaml) | Cấu hình và Secret mẫu cho thông báo Slack/Gmail. |

## Tạo cluster và chạy ứng dụng

Chạy Docker Desktop ở chế độ Linux containers. Cần kind, kubectl và Helm. Từ PowerShell ở thư mục `lab03`:

```
kind create cluster --name nt548 --config kind-config.yaml
helm upgrade --install cilium oci://quay.io/cilium/charts/cilium --version 1.20.5 --kube-context kind-nt548 -n kube-system -f cilium-values.yaml
kubectl --context kind-nt548 -n kube-system rollout status ds/cilium --timeout=5m
kubectl --context kind-nt548 wait --for=condition=Ready node/nt548-control-plane --timeout=3m
docker build -t lab03-microservices:local .
kind load docker-image lab03-microservices:local --name nt548
kubectl --context kind-nt548 apply -f catalog.yaml -f orders.yaml -f frontend.yaml
kubectl --context kind-nt548 -n lab03 get deploy,pods,svc
kubectl --context kind-nt548 -n lab03 port-forward svc/frontend 18002:8000
```

Mở http://localhost:18002/ và kiểm tra dòng **Order 101: 2 × Keyboard (pending)**. Giữ cửa sổ port-forward chạy nếu muốn tiếp tục tạo lưu lượng từ frontend; dùng cửa sổ PowerShell khác cho các bước kế tiếp.

## Cài giám sát và nạp dashboard

Chart kube-prometheus-stack **96.2.1** triển khai cả Prometheus, Grafana, Alertmanager, Node Exporter và kube-state-metrics.

```
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm upgrade --install monitoring prometheus-community/kube-prometheus-stack --version 96.2.1 --kube-context kind-nt548 -n monitoring --create-namespace -f values.yaml
kubectl --context kind-nt548 apply -f service-monitor.yaml -f prometheus-rules.yaml
kubectl --context kind-nt548 apply -k dashboards
```

Lệnh `apply -k dashboards` dùng Kustomize có sẵn trong `kubectl`, chạy giống nhau trên Windows, Linux và macOS. Kustomize đọc trực tiếp hai file JSON và cập nhật ConfigMap `lab03-grafana-dashboards` trong namespace `monitoring`.

Sau khi nạp dashboard, thực hiện mục [Truy cập ba giao diện qua HTTPS](#truy-cập-ba-giao-diện-qua-https) trước khi kiểm tra giao diện hoặc thử cảnh báo.

Trong Prometheus, kiểm tra Catalog ở trang Targets hoặc chạy `up{namespace="lab03",service="catalog"}`. Kết quả `1` nghĩa là target `UP`. Tải lại frontend để sinh lưu lượng. Hai dashboard tự xây là **NT548 · Kubernetes** và **NT548 · Catalog**. Dashboard Kubernetes có dropdown namespace, mặc định `lab03`.

Grafana dùng tài khoản admin. Đọc mật khẩu ngay trên máy khi cần:

```
$encoded = kubectl --context kind-nt548 -n monitoring get secret monitoring-grafana -o jsonpath='{.data.admin-password}'
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded))
```

## Thử cảnh báo

Ba rule được định nghĩa trong [`prometheus-rules.yaml`](prometheus-rules.yaml):

| Rule | Điều kiện |
|---|---|
| `Lab03CatalogDown` | Prometheus không scrape được Catalog hoặc không thấy target trong 45 giây. |
| `Lab03CatalogHigh5xx` | Tỷ lệ HTTP 5xx tính trên cửa sổ 1 phút vượt 20% liên tục trong 30 giây. |
| `Lab03NodeHighCPU` | CPU của node tính trên cửa sổ 5 phút vượt 90% liên tục trong 2 phút. |

Để thử `Lab03CatalogHigh5xx`, tạo phản hồi 503 trên Catalog của lab trong khoảng 75 giây:

```
@'
(async () => {
  const end = Date.now() + 75000;
  while (Date.now() < end) {
    const response = await fetch("http://catalog:8001/products?fail=1");
    if (response.status !== 503) throw new Error("Expected HTTP 503");
    await new Promise(resolve => setTimeout(resolve, 500));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
'@ | kubectl --context kind-nt548 -n lab03 exec -i deployment/frontend -- node
```

Trong lúc tạo lỗi, mở Alerts ở Prometheus và Alertmanager rồi kiểm tra Lab03CatalogHigh5xx chuyển sang Firing.

### Cấu hình Slack và Gmail bằng YAML

Sao chép hai file mẫu sang file local rồi điền thông tin. Cả hai file local đã được Git bỏ qua.

```
Copy-Item alertmanager-secret.example.yaml alertmanager-secret.local.yaml
Copy-Item alertmanager-config.example.yaml alertmanager-config.local.yaml
notepad alertmanager-secret.local.yaml
notepad alertmanager-config.local.yaml
```

Trong file Secret, điền webhook Slack và Gmail App Password ở stringData. Trong file AlertmanagerConfig, điền tên kênh và các địa chỉ gửi, nhận. Giữ nguyên tên Secret và hai key để Alertmanager tham chiếu đúng.

Nếu cluster mới chưa có Secret, chạy lệnh create dưới đây. Nếu Secret đã tồn tại, dùng lệnh replace với cùng file và tên Secret.

```
kubectl --context kind-nt548 create -f alertmanager-secret.local.yaml
# Dùng lệnh này khi Secret đã tồn tại
# kubectl --context kind-nt548 replace -f alertmanager-secret.local.yaml
kubectl --context kind-nt548 apply -f alertmanager-config.local.yaml
```

Chạy lại bài thử 503. Kiểm tra thông báo trong kênh Slack đã chọn và hộp thư nhận Gmail. Chỉ đưa hai file example lên GitHub.

## Truy cập ba giao diện qua HTTPS

```
helm upgrade --install cert-manager oci://quay.io/jetstack/charts/cert-manager --version v1.21.3 --kube-context kind-nt548 -n cert-manager --create-namespace --set crds.enabled=true
kubectl --context kind-nt548 -n cert-manager rollout status deployment/cert-manager-webhook --timeout=3m
kubectl --context kind-nt548 apply -f monitoring-ingress.yaml
kubectl --context kind-nt548 -n monitoring wait --for=condition=Ready certificate --all --timeout=3m
kubectl --context kind-nt548 -n monitoring get ingress,certificate
```

- Grafana: https://grafana.lab03.localhost:18443
- Prometheus: https://prometheus.lab03.localhost:18443
- Alertmanager: https://alertmanager.lab03.localhost:18443

Ingress dùng class cilium. Cổng 18443 của máy ánh xạ tới cổng HTTPS 8443 trên node kind. ClusterIssuer cấp chứng chỉ self-signed cho từng tên. Nếu cần chỉ định địa chỉ loopback khi kiểm tra cục bộ, dùng:

```
curl.exe --noproxy "*" --resolve "grafana.lab03.localhost:18443:127.0.0.1" -k https://grafana.lab03.localhost:18443/api/health
curl.exe --noproxy "*" --resolve "prometheus.lab03.localhost:18443:127.0.0.1" -k https://prometheus.lab03.localhost:18443/-/ready
curl.exe --noproxy "*" --resolve "alertmanager.lab03.localhost:18443:127.0.0.1" -k https://alertmanager.lab03.localhost:18443/-/ready
```

## Kiểm tra kết quả và lưu minh chứng

| Nội dung | Kết quả kỳ vọng | Ảnh hoặc log cần lưu |
|---|---|---|
| Triển khai ứng dụng | Các Deployment và Pod `frontend`, `catalog`, `orders` đều `Ready`; trang frontend hiển thị **Order 101: 2 × Keyboard (pending)**. | Output `kubectl --context kind-nt548 -n lab03 get deploy,pods,svc` và ảnh trang frontend. |
| Thu thập metrics | Target Catalog là `UP`; truy vấn `up{namespace="lab03",service="catalog"}` trả về `1`. | Trang Targets và kết quả truy vấn trong Prometheus. |
| Dashboard Grafana | Dashboard Kubernetes có dữ liệu với namespace `lab03`; dashboard Catalog có request rate và độ trễ sau khi tải lại frontend. | Ảnh hai dashboard có số liệu và khoảng thời gian hiển thị. |
| Phát hiện và gửi cảnh báo | `Lab03CatalogHigh5xx` chuyển sang `Firing` trong Prometheus và xuất hiện trong Alertmanager; Slack/Gmail nhận thông báo nếu đã cấu hình. | Ảnh hai giao diện trong lúc tạo lỗi; lưu thêm thông báo thực nhận nếu đã kiểm tra Slack/Gmail. |
| Truy cập qua HTTPS | Ba chứng chỉ ở trạng thái `Ready`; Grafana, Prometheus và Alertmanager phản hồi qua đúng hostname. | Output `kubectl --context kind-nt548 -n monitoring get ingress,certificate` và kết quả ba lệnh kiểm tra HTTPS. `-k` bỏ qua xác thực chứng chỉ self-signed khi kiểm tra cục bộ. |

Trong báo cáo, ghi **thao tác → kết quả thực tế → ảnh hoặc log** cho từng mục đã chạy. Lưu minh chứng trong báo cáo hoặc thư mục `evidence/` được Git bỏ qua. Che webhook Slack, mật khẩu và địa chỉ email cá nhân trước khi chia sẻ.

## Thu hồi tài nguyên

Dừng port-forward bằng `Ctrl+C`. Sau khi lưu minh chứng, nếu cluster `nt548` được tạo riêng cho Lab 03, có thể xóa toàn bộ cluster và dữ liệu giám sát bên trong:

```powershell
kind delete cluster --name nt548
kind get clusters
```

Kỳ vọng: danh sách không còn `nt548`.
